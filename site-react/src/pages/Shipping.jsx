import Seo from '../components/Seo'
import { buildBreadcrumbJsonLd, SITE_URL } from '../utils/seo'

export default function Shipping() {
  const pageTitle = 'Shipping and delivery | linghux watercolor art'
  const pageDescription = 'Shipping details for linghux original watercolor paintings and prints by Wendy Zhang, including tracked delivery in Canada and the United States.'
  const pageUrl = `${SITE_URL}/shipping`
  const jsonLd = buildBreadcrumbJsonLd([
    { name: 'Home', url: '/' },
    { name: 'Shipping and delivery', url: '/shipping' },
  ])

  return (
    <>
      <Seo
        title={pageTitle}
        description={pageDescription}
        url={pageUrl}
        keywords="linghux shipping, watercolor art shipping, Wendy Zhang art shipping, Canada art shipping, United States art shipping"
        jsonLd={jsonLd}
      />
      <section id="shipping" className="main style2 about-section">
        <div className="box style2">
          <header>
            <h2>Shipping & Delivery</h2>
          </header>
          <h3>Originals and limited edition prints</h3>
          <p>These pieces ship directly from Wendy’s Toronto studio. Each package is tracked and insured, or the applicable insurance route will be shown before payment.</p>
          <p>Studio shipping rates and international delivery estimates are being finalized. Until they are confirmed, the checkout will show a placeholder or a contact-for-quote option for the relevant destination.</p>

          <h3>Open edition prints</h3>
          <p>Open edition prints are unsigned, made to order, and fulfilled by a print partner close to the delivery address whenever available.</p>
          <p>Gelato shipping is quoted at checkout and will be shown separately from any studio items in the same basket.</p>

          <h3>Duties and delivery times</h3>
          <p>Orders outside Canada may be charged import duties or taxes by the destination country on delivery. These charges are not included in item or shipping prices.</p>
          <p>Studio delivery estimates vary by destination and carrier. International orders typically take longer than domestic shipments. Open edition print delivery estimates are shown with the shipping quote.</p>
          <p>Tracking is provided once an order ships. If a large original or an otherwise unquoted destination requires special handling, Wendy will confirm the route and price by email first.</p>

          <h3>Returns & Damaged Items</h3>
          <p>All sales are final, with no refunds or returns. If a studio item arrives damaged, contact Wendy at <a href="mailto:linghuxiaolhx@gmail.com">linghuxiaolhx@gmail.com</a> and we will find a way to make it right.</p>
          
          <h3>Customs & Duties</h3>
          <p>International customers are responsible for any customs duties or import taxes charged by their country.</p>

          <h3>Delivery Times</h3>
          <p>Delivery times vary by destination and carrier. Tracking information will be provided once your order has shipped.</p>
        </div>
      </section>
    </>
  )
}
