# linghux Website Setup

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
dreamLake/dreamLake-5r.jpg   # 5x7
dreamLake/dreamLake-4x5.jpg  # 8x10 and 16x20
dreamLake/dreamLake-3x4.jpg  # 12x16 (Dream Lake now offers this size)
dreamLake/dreamLake-2x3.jpg  # 12x18 and 24x36
```

Use the same naming convention for other artwork IDs (for example, `petitPalais/petitPalais-4x5.jpg`). The 12x16 size uses a 3:4 file. Never make this Blob public. `/api/gelato-artwork` serves a private file only through a signed, expiring URL generated server-side for Gelato.

To test Dream Lake safely, connect the private Blob store to the Vercel project, configure `GELATO_API_KEY` and `GELATO_FILE_URL_SECRET` in Preview, use Stripe test-mode products/prices, keep `GELATO_ORDER_TYPE=draft`, and complete a test checkout. Confirm the shipping quote and review the resulting draft in Gelato before considering production activation. Studio shipping amounts remain unset placeholders until rates are chosen.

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

Testing with live stripe key:

Careful way: pull production env into a separate local file, then run Vercel dev with it only when you need to check live Stripe data.

From site-react:

cd site-react
vercel link
vercel env pull .env.production.local --environment=production
Then inspect that .env.production.local has STRIPE_SECRET_KEY. Do not commit it. It should be ignored because site-react/.gitignore ignores .env*.local.

To use it locally:

cp .env.local .env.local.backup
cp .env.production.local .env.local
vercel dev
Then test only the prices endpoint first:

curl -i -X POST http://localhost:3000/api/prices \
  -H 'Content-Type: application/json' \
  -d '{"itemIds":["signalHill:open-edition-prints:5x7"]}'
After testing, restore your normal dev env:

mv .env.local.backup .env.local
