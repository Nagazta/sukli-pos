# Sukli POS

Offline-first point of sale for small businesses using phones and tablets. The project includes a marketing homepage and an installable, device-local web workspace.

## Run

No npm dependencies or backend are needed. From the repository root:
```sh
python3 -m http.server 8000
```
Open http://localhost:8000 for the homepage or http://localhost:8000/app/ for the POS. The service worker requires HTTPS or localhost. For use on a phone or tablet, serve the project over HTTPS, open /app/, wait for **Offline ready**, and use the supported browser's Install app / Add to Home Screen option. After the first successful cache setup, the app shell and saved records are available without internet. The repository is published on GitHub Pages at https://nagazta.github.io/sukli-pos/ (app: https://nagazta.github.io/sukli-pos/app/).

## Implemented features

- Dashboard: daily net sales, order count, units sold, weekly and month-to-date sales charts, and stock alerts.
- Local accounts: one owner PIN setup, cashier profiles with separate PINs, sign-in/switching, owner account management and cashier-specific transaction history.
- Items: add, read, edit, search, reversible delete (archive), restore, unique SKU validation, optional locally stored product photos.
- Inventory: optional per-item stock tracking, stock in/out, thresholds, chronological movement audit, responsive table/cards.
- Orders: cart, quantities, payment method recording, live cash received/change, total-based cash shortcuts, required e-wallet provider/reference validation, and configured discounts/promotions, atomic completed sale plus inventory deduction.
- Sales: historical transaction/item snapshots, inclusive date and cashier filtering, transaction detail, sales summary and item-level CSV exports (including e-wallet provider/reference and discounts/promos).
- Expenses: record multi-item store-cash purchases with fractional quantities, unit costs, vendor and notes; cashier-scoped history, owner filtering/void audit, and line-level CSV. Dashboard shows daily cash sales minus recorded cash expenses.
- Offline: IndexedDB and service-worker cache for the local application shell, standalone PWA manifest and icons, no network API or cloud database.
- Full-data JSON backup download. Store backups outside the device; automated restore is not implemented yet.

## Validate

```sh
npm test
```
Uses the built-in Node test runner, no dependency installation. Tests cover price validation, catalog CRUD, stock movements and insufficient stock, exact payment change, atomic sale domain behavior, sale snapshots, date filtering, and CSV formula-injection protection.

## Data and limitations

- All amounts are fixed-point Philippine peso centavos. Prices and quantity validation are enforced in domain code.
- New items default to untracked stock in the UI. Existing items without a tracking flag continue tracking stock; disabling retains the last counted balance for re-enabling. Product photos (JPG, PNG, WebP, up to 10 MB) are resized to a maximum of 640 px, stored locally, and included in JSON backups.
- Business records are local to the browser profile and origin. This is a single-device MVP; there is no cloud account, server synchronization, or payment gateway. Card and e-wallet options record a payment manually; they do not charge a payment account or verify payment authenticity. New e-wallet sales require a provider and reference; duplicate references for the same provider are rejected on the device. Older e-wallet records without this data remain valid and show Not recorded in details.
- Owner and cashier PINs are salted and derived using Web Crypto PBKDF2; they are not stored in plaintext. Accounts enforce roles in normal app use, not a security boundary against access to browser developer tools or the device storage. Data itself is not encrypted; PINs can be guessed offline. Reloading or switching accounts requires signing in again. There is no owner PIN recovery; the owner can reset cashier PINs. Existing transactions remain Unassigned, new sales preserve the cashier ID and name at the time of sale. JSON backups omit PIN credentials.
- Archived items are hidden from orders while their historical transactions stay intact. Stock is not silently discarded.
- Browser data can be removed by the user, the browser or uninstalling the app. CSV is a reporting export; JSON backup is a business data snapshot with account profiles (excluding PIN credentials) but import/restore is a follow-up feature.
- Tax, actual payment refunds/reversals, legal receipt compliance, barcode hardware, cash drawer integration, and multi-device synchronization are outside the initial MVP. Validate these requirements before production use.
- Installation and offline behavior vary by browser and platform. The first load and update delivery need a secure origin and internet connection.

## Development phases

1. Catalog foundation, responsive app, and IndexedDB storage.
2. Inventory and stock movement history.
3. Ordering, checkout, and sales records.
4. Dashboard, reporting, and installable offline app.

5. Retail-inspired visual redesign.
6. Optional photos and stock tracking, responsive inventory, live cash tender, action feedback and loading states.

7. Local owner and cashier accounts, cashier attribution and sales filtering, weekly and monthly reporting.

8. Total-based quick cash amounts, validated e-wallet provider and reference, duplicate-reference protection, payment details and CSV columns.

9. Owner settings for discounts and promotions; centered touch navigation; validated pricing and free-item inventory with sales audit.

10. Store cash expenses, cashier-attributed records, daily cash movement, detailed expenses CSV and auditable owner-only voids.

11. Multi-product discounts and promotions, optional total discounted-unit caps, cashier bulk quantity selection and detailed sales audit.

12. Repeatable product gift promotions, combined discount and promotion selection, cart-add feedback, audited order voids with optional owner PIN, and paginated sales history.

### Offers
- Owner can add, edit, enable and disable discounts. Senior and PWD custom presets start at 10% but are disabled until reviewed. These are **not statutory rates**; Philippine required discounts and VAT treatment depend on eligibility and product/service. No VAT, ID verification, tax receipt or statutory compliance calculation is implemented. Confirm the applicable requirements before enabling.
- Cashiers may select one promotion and one discount together. For percentage combinations, apply the promotion first and then the discount to the remaining eligible price. Free items never receive a further discount. Owners can restrict a percentage discount to several selected products or all products, and optionally limit the total number of discounted units per order. Cashiers can apply it to all eligible units or enter quantities for multiple products in one checkout. Promotions may require minimum guests (entered by cashier) or a combined minimum quantity of purchased units across multiple qualifying products (not a minimum per product); percentage rewards may apply to all, qualifying, or separately selected products, with an optional discounted-unit limit. Item-based free-product rewards repeat for every complete qualifying group by default, including previously configured item gift promos; the owner can choose once per order instead. Guest-based free gifts remain once per order. Free items consume tracked stock and count in units dispensed. Fully free orders are not supported.
- Net sales represent amounts actually due after discounts. CSV gross values are before discounts (including free product catalog value); separate net and discount columns show reductions. New item-level CSV records include the discounted quantity for each percentage-discounted product. Historical transactions remain unchanged.

### Store cash expenses
- From Orders, Dashboard, or Expenses, record a purchase paid from store cash. Enter what was bought, quantity (up to three decimal places), unit, and unit cost. Multiple purchase lines form a single recorded expense, with optional vendor/notes and exact centavo rounding on each line.
- Cashiers see their own expenses; the owner can review all cashiers, filter by dates and cashier, and void a mistaken record with a required reason. Voided expenses remain in history and CSV but are excluded from totals. The CSV shows one row per item, with the expense total once (first line), and records void status/reason.
- Cash movement is the sum of completed cash sales after discounts, minus non-voided expenses, attributed to the active cashier (or the whole store for the owner). It is not a physical cash balance or profit figure: opening float, cash deposits/withdrawals, other payments, and refunds are not included. A negative value is permitted. Expense purchases do not automatically adjust product inventory.
- Data is saved in the existing local IndexedDB workspace, included in JSON backups, and available offline after the updated app shell is cached.


### Order voids and Sales pagination
- Completed orders can be voided with a reason. Cashiers can void only their own orders, and owners can void any order. Settings → Order security defaults to no owner approval; when enabled, cashiers must obtain owner PIN approval for each void. Approval is verified locally and tied to that transaction. PIN controls are local app controls rather than a secure boundary against device-storage access.
- Voids restore only stock originally deducted by that sale (including free items), retain the transaction and audit history, and exclude the original sale from net sales, transaction counts, cash movement, and units sold. A void does not return money, reverse card or wallet payments, or prove that physical stock was returned. Verify the refund and physical stock separately and adjust inventory when necessary. The existing wallet reference protection remains in place even after voiding a record; review the original payment rather than recording the same reference again.
- Sales history displays 10 rows by default, with 20 and 50 as options. Date/cashier filters reset the page. CSV exports still include the entire filtered history, not just the current page. Original gross and net transaction amounts are retained for auditing; use the included_net_sales_php or included_line_total_php fields to total non-voided records. Both offer names and reductions, status and void reason appear in new exports.
