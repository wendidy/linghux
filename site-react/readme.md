# linghux Website Setup
<!-- todo: show "item has been added to cart mesage" -->
## Domain

* Domain: `linghux.com` (Namecheap)
---

## Frontend

* Framework: React + Vite
* Hosting: Vercel
* Auto deploy on `git push`
* pointing at ./site-react

---

## Backend

Main site hosted on **Vercel**. Secrets and env vars are stored on vercel.
If new env vars are introduced, do **vercel link** under linghux-blog

Production domain env var:

* `SITE_URL=https://linghux.com`

Security hardening checklist:

* `SECURITY_HARDENING.md` contains the recommended Vercel Firewall/WAF, CDN rate limiting, and bot protection rules for this project.

___

## 💳 Payments

* Provider: Stripe
* Flow:

  ```
  React frontend → /api/checkout → Stripe Checkout → payment
  ```
* Secret key stored in:

  ```
  Vercel → Environment Variables → STRIPE_SECRET_KEY
  ```

Stripe webhook endpoint:

```
https://linghux.com/api/stripe-webhook
```

---

## DB
Neon is storing limited-edition inventory state, completed Stripe orders, and Mail Club waitlist emails in this codebase.

Set `DATABASE_URL` to the Neon connection string in local and deployment environments. The schema is initialized by `api/db.js`, including the `mail_club_waitlist` table with one unique row per email.

Specifically, `api/db.js` creates these tables:

For every selectable size, create an active Stripe product whose product name exactly matches the SKU, for example:

universityOfDenver:limited-edition-prints:5x7

Then set:

Stripe product default price = that size’s price
For limited editions only: Stripe product metadata edition_cap=100 or whatever the cap is
Neon inventory will use:

product_id: Stripe product ID
sku: readable size SKU
cap
sold
reserved
The inventory row is created/updated when checkout reserves stock. You can also pre-seed rows manually if you want inventory visible in Neon before the first checkout.

id
product_id
quantity
status
created_at

orders

id
payment_intent_id
customer_email
customer_name
customer_phone
shipping_name
shipping_phone
shipping_address
billing_address
currency
amount_subtotal
amount_total
payment_status
notified_at
notification_error
created_at
updated_at

order_items

id
order_id
price_id
product_id
title
quantity
unit_amount
amount_subtotal
amount_total
currency
product_metadata
created_at

## Order Notifications

Completed orders are handled by `/api/stripe-webhook`.

Flow:

1. Stripe Checkout completes payment.
2. Vercel receives the `checkout.session.completed` webhook.
3. The webhook finalizes reserved inventory.
4. The webhook stores the order and its line items in Neon.
5. The webhook emails the order details to you through Resend.

Required Vercel environment variables for notifications:

* `RESEND_API_KEY`
* `ORDER_NOTIFICATION_EMAIL_TO`
* `ORDER_NOTIFICATION_EMAIL_FROM`

Suggested values:

* `ORDER_NOTIFICATION_EMAIL_TO=you@your-inbox.com` or your preferred inbox
* `ORDER_NOTIFICATION_EMAIL_FROM=orders@linghux.com`

The order email includes:

* customer name
* customer email
* customer phone
* shipping address
* billing address
* items ordered
* paid total

## Gelato open-edition prints

Open-edition print sizes and Gelato product UIDs are defined in `src/data/gelatoProducts.js`. Create **one active Stripe product per available size**, named exactly `Gelato:open-edition-prints:<size>` (for example, `Gelato:open-edition-prints:8x10`). All artworks with that size use the same Stripe product and price; do not create artwork-specific Stripe products. Each artwork only offers the sizes listed in `src/data/portfolio.js`. Set the product's default price to the USD price; add any other accepted currency prices to that same product.

The Gelato integration uses server-side Vercel environment variables:

* `GELATO_API_KEY` — Gelato API key; never put this in frontend code.
* `GELATO_FILE_URL_SECRET` — random signing secret used to create expiring download links for Gelato. Generate a different secret for Preview and Production; keep it only in Vercel environment variables.
* `GELATO_ORDER_TYPE` — defaults to `draft` for safety. Keep it as `draft` while testing; only set to `order` after verifying a test draft and intentionally enabling paid production fulfillment.
* `GELATO_API_BASE_URL` — optional; defaults to Gelato's v4 order API.

Print-ready JPGs are stored in the connected private Vercel Blob store `gelato-artwork`. The store must be connected to the Vercel project/environment running the API; the Blob SDK reads private files server-side. The Blob paths are relative to the store root, with one folder per artwork:

```text
dreamLake/dreamLake-4x5.jpg  # 8x10 and 16x20
dreamLake/dreamLake-2x3.jpg  # 24x36
```

Use the same naming convention for other artwork IDs (for example, `petitPalais/petitPalais-4x5.jpg`). Other supported sizes use `-5r.jpg` for 5x7, `-3x4.jpg` for 12x16, and `-2x3.jpg` for 12x18. Each artwork only offers sizes listed for it in `src/data/portfolio.js`. Never make this Blob public. `/api/gelato-artwork` serves a private file only through a signed, expiring URL generated server-side for Gelato.

To test Dream Lake safely, connect the private Blob store to the Vercel project, configure `GELATO_API_KEY` and `GELATO_FILE_URL_SECRET` in Preview, use Stripe test-mode products/prices, keep `GELATO_ORDER_TYPE=draft`, and complete a test checkout. Confirm the shipping quote and review the resulting draft in Gelato before considering production activation. Studio regional shipping rates are defined in `src/server/api/shippingRates.js`.

For Gelato baskets, the cart collects the country, postal code, and only the recipient/address details needed for fulfillment. It offers the supported Gelato destinations for this 200gsm product. Stripe Checkout does not collect a second shipping address, so the address used for the Gelato quote remains the fulfillment address and the quoted amount is charged as the final shipping price. The server verifies that the address country and postal code match the quote destination before creating checkout.

## Checkout limitations

* Checkout and shipping quotes accept at most **20 line items**. Repeated variants count as separate lines. Quantity defaults to 1; if provided, it must be an integer from **1 to 10**. Long order metadata is split across keys to stay within Stripe's 500-character-per-value and 50-key limits.
* Only **USD** and **CAD** are supported. Each item must resolve to an active Stripe price in the selected currency.
* A checkout can combine **Gelato** prints with **studio-fulfilled** items. The cart shows separate shipping options and a combined shipping total.
* Gelato checkout requires a supported destination from `src/data/gelatoCountries.js`, a postal code, and a complete cart shipping address (recipient name, street, city, country, and postal code; state/province is also required for the US and Canada). The country and postal code must match the shipping quote.
* Gelato shipping is re-quoted on the server at checkout. If the shipment method or amount changed since the cart quote, checkout returns an updated quote and the customer must review it and retry.
* Stripe Checkout requires a billing address and collects a phone number. For non-Gelato orders it collects a shipping address limited to the selected country; Gelato uses the address entered in the cart instead. Stripe checks required fields and basic address formats, but does not guarantee that an address is deliverable. Pre-payment deliverability checks require collecting the address in the app and integrating an address-validation service.
* Studio shipping is available to ISO countries except Belarus, Cuba, Iran, North Korea, Russia, Sudan, Syria, Bahrain, Haiti, Iraq, Israel, Kuwait, Lebanon, Libya, Somalia, the United Arab Emirates, and Yemen. Regional estimates are in `src/server/api/shippingRates.js`; US and Canadian checkout also need Stripe paid shipping rate IDs (`STUDIO_US_PAID_SHIPPING_RATE_ID` / `STUDIO_CA_PAID_SHIPPING_RATE_ID`; free-rate IDs and thresholds are optional). Other regions are charged as a studio-shipping line item.
* Gelato open-edition prints are limited to `src/data/gelatoCountries.js`. Mixed carts explain when studio items can ship but Gelato prints cannot. Shipping questions can be sent to `linghuxiaolhx@gmail.com`.
* US checkout automatically adds a **50% tariff contribution** to original paintings and limited edition prints. Open-edition prints and Mail Club products are exempt.
* Inventory-capped items are reserved during checkout. Checkout sessions expire after **31 minutes by default**. `RESERVATION_TTL_MINUTES` can be increased but not set below 31 minutes; Stripe's Checkout session expiry bounds also apply.
* Promotion-code entry and automatic tax are not currently enabled in the Stripe Checkout Session.
* In-process rate limits allow up to 20 checkout requests per IP per minute and 60 shipping-quote requests per IP per minute.

## 📬 Newsletter (Beehiiv)

* Platform: Beehiiv
* Publication: linghux

### Domains

* Newsletter site: `letters.linghux.com`
* Sending email: `wendy@linghux.com`

### DNS (Namecheap)

* CNAME:

  ```
  letters → cname.beehiiv.com
  ```
* TXT (verification + email):

  ```
  _beehiiv-authentication-xxxxx
  SPF (merged):
  v=spf1 include:spf.efwd.registrar-servers.com include:spf.beehiiv.com ~all
  ```
* DKIM:

  ```
  beehiiv._domainkey → (provided by Beehiiv)
  ```

## 📧 Email Setup

* Sending: Beehiiv (`wendy@linghux.com`)
* Replies: routed to personal inbox (Gmail)
* Important:

  * SPF + DKIM configured to avoid spam

---


## 🔄 Future Improvements

* Add USD payout optimization (Wise)
* Improve newsletter section design

## 🔍 SEO Improvements and Recommendations

### What changed in `site-react`
* Added `src/components/Seo.jsx` so page titles and meta descriptions are updated dynamically in the React app.
* Added `src/utils/seo.js` to build descriptive image alt text and product page descriptions automatically.
* Updated `src/pages/WorkPortfolioItem.jsx` to use descriptive alt tags that include title, location, and medium when available.
* Updated `src/pages/PortfolioList.jsx` so gallery card images use better alt text and category pages have their own metadata.
* Updated `src/pages/Home.jsx` and `site-react/index.html` with stronger default page title and meta description.

### Recommended SEO strategy

1. Effective long-term choice: migrate `site-react` to Next.js.
   * Next.js gives you server-side rendering / static generation, which is the strongest way to improve SEO for product pages.
   * Use `next-sitemap` to generate `sitemap.xml` automatically.
   * Use Google Search Console to verify the domain and monitor search indexing.
   * Use Google Analytics 4 for page analytics and conversion tracking.

2. Easier immediate path: keep the Vite React app and optimize content.
   * Add dynamic meta tags with a lightweight `Seo` component.
   * Ensure every product image alt tag includes location + medium.
   * Add structured data later if you want product/offer rich results.

### Keywords to prioritize

* original watercolor painting for sale
* plein air watercolor art
* Canadian watercolor artist
* original framed watercolor painting
* buy original landscape painting
* Newfoundland art for sale
* Signal Hill painting
* St John's Newfoundland watercolor
* Canadian landscape watercolor
* original plein air painting framed
* small watercolor painting for sale Canada
* one of a kind watercolor wall art
* affordable original watercolor painting

---

### Safe local Stripe testing

Never copy Production environment variables into `.env.local` to test checkout. That makes Stripe create live-mode checkout sessions, and Stripe test cards (such as `4242 4242 4242 4242`) are rejected in Live mode.

For a local end-to-end test:

1. In Stripe Dashboard, enable **Test mode** and create/use test-mode products and prices for the Gelato print SKUs.
2. Set `STRIPE_SECRET_KEY` in the ignored `site-react/.env.local` to the Stripe **test** secret key (`sk_test_...`). Do not use the Production value (`sk_live_...`) or expose either key through a `VITE_` variable.
3. Configure the other local server-side values needed by the routes you are testing, including a test webhook secret from Stripe CLI and `GELATO_ORDER_TYPE=draft`.
4. Run `vercel dev` from `site-react` so Vercel API routes run locally. `npm run dev` starts only Vite and does not provide these API routes.
5. To receive local Stripe webhook events, run `stripe listen --forward-to localhost:3000/api/stripe-webhook` (replace `3000` with the port printed by `vercel dev`) and set the CLI's printed `whsec_...` value as local `STRIPE_WEBHOOK_SECRET`.
6. Use Stripe's test card `4242 4242 4242 4242`, any future expiry date, and any CVC. Confirm the payment appears only under Stripe Test mode.

For Gelato, the configured `GELATO_API_KEY` calls the Gelato API and `GELATO_ORDER_TYPE=draft` requests a draft order; it is not a Stripe test-mode setting. Check that the key belongs to the intended Gelato account and confirm the draft in that account. The private Blob file endpoint also needs a public HTTPS base URL reachable by Gelato; `localhost` is not reachable by Gelato, so use a Preview deployment for the complete quote/file-download test.

### Special orders

replace "Add to basket" with "Inquire to purchase," which uses your contact form. You then reply with the exact shipping and insurance quote, and send a Stripe payment link for the total. That also suits the personal tone of your brand ("Tell me a little about it"), and it's the process you already used when you offered White Peonies by email before it went live.