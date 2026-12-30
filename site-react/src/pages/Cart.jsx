import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCart } from '../context/CartContext'
import { useCurrency } from '../context/CurrencyContext'
import { useAvailability } from '../hooks/useAvailability'
import PriceText from '../components/PriceText'
import Seo from '../components/Seo'
import { formatCurrency, PRICE_LABELS } from '../utils/stripePrices'
import { getEditionLabel, isLimitedEdition, isOpenEdition, isOriginal } from '../utils/artwork'
import { isGelatoCountryCode } from '../data/gelatoCountries'
import {
  isRestrictedShippingCountry,
  SHIPPING_COUNTRIES,
} from '../data/shippingDestinations'
import {
  clearPendingCheckoutSession,
  readPendingCheckoutSession,
  rememberPendingCheckoutSession,
} from '../utils/pendingCheckoutSession'

export default function Cart() {
  const {
    items,
    updateQuantity,
    removeItem,
    clearCart,
    subtotal,
    priceById,
    pricesLoading,
    pricesError,
  } = useCart()
  const { currency, setCurrency } = useCurrency()
  const hasOnlyGelatoItems = items.length > 0 && items.every((item) => isOpenEdition(item))
  const hasGelatoItems = items.some((item) => isOpenEdition(item))
  const [shippingCountry, setShippingCountry] = useState(() => (currency === 'CAD' ? 'CA' : 'US'))
  const canShipGelatoToCountry = isGelatoCountryCode(shippingCountry)
    && !isRestrictedShippingCountry(shippingCountry)
  const needsGelatoAddress = hasGelatoItems && canShipGelatoToCountry
  const [postalCode, setPostalCode] = useState('')
  const [shippingAddress, setShippingAddress] = useState({
    name: '',
    line1: '',
    city: '',
    state: '',
  })
  const [shippingQuote, setShippingQuote] = useState(null)
  const [shippingQuoteLoading, setShippingQuoteLoading] = useState(false)
  const [isCheckingOut, setIsCheckingOut] = useState(false)
  const [error, setError] = useState('')
  const itemIds = useMemo(() => items.map((item) => item.priceId || item.id).filter(Boolean), [items])
  const {
    availabilityById,
    loading: availabilityLoading,
    error: availabilityError,
  } = useAvailability(itemIds)

  const priceForItem = useCallback(
    (item) => priceById[item.priceId || item.id] || null,
    [priceById]
  )

  useEffect(() => {
    setShippingCountry(currency === 'CAD' ? 'CA' : 'US')
  }, [currency])

  useEffect(() => {
    if (!items.length || !shippingCountry) return undefined
    const gelatoNeedsPostalCode = needsGelatoAddress
      && !postalCode.trim()
    if (gelatoNeedsPostalCode) {
      setShippingQuote(null)
      setShippingQuoteLoading(false)
      return undefined
    }

    const controller = new AbortController()
    setShippingQuoteLoading(true)
    setShippingQuote(null)
    const lineItems = items.map((item) => ({
      id: item.id,
      quantity: item.quantity,
    }))
    fetch('/api/shipping-quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lineItems,
        country: shippingCountry,
        postalCode,
        currency,
      }),
      signal: controller.signal,
    })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(payload.error || 'Unable to calculate shipping')
        setShippingQuote(payload)
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        setShippingQuote({ error: err.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setShippingQuoteLoading(false)
      })
    return () => controller.abort()
  }, [items, shippingCountry, postalCode, currency])

  useEffect(() => {
    const pending = readPendingCheckoutSession()
    if (!pending?.sessionId) return undefined

    const controller = new AbortController()
    fetch('/api/checkout-cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: pending.sessionId }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}))
          throw new Error(payload?.error || 'Unable to release the previous checkout reservation')
        }
        clearPendingCheckoutSession(pending.sessionId)
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        setError('Your previous checkout was not completed. Its reserved items will be released automatically soon.')
      })

    return () => controller.abort()
  }, [])

  const availabilityForItem = useCallback(
    (item) => availabilityById[item.priceId || item.id] || null,
    [availabilityById]
  )

  const isItemUnavailable = (item) => {
    const availability = availabilityForItem(item)
    if (!availability) return false
    if (Boolean(availability.soldOut)) return true
    if (typeof availability.available === 'number' && item.quantity > availability.available) return true
    return false
  }

  const cartCurrency = useMemo(() => {
    const match = items.find((item) => priceForItem(item)?.currency)
    if (!match) return 'USD'
    return priceForItem(match)?.currency || 'USD'
  }, [items, priceForItem])
  const shippingCurrency = shippingQuote?.options?.[0]?.currency || cartCurrency
  const shippingTotalCents = useMemo(() => {
    if (!shippingQuote?.options?.length) return null
    const pricedOptions = shippingQuote.options.filter((option) => (
      option.amountCents != null && option.currency === shippingCurrency
    ))
    if (pricedOptions.length !== shippingQuote.options.length) return null
    return pricedOptions.reduce((sum, option) => sum + option.amountCents, 0)
  }, [shippingQuote, shippingCurrency])
  const usStudioTariffCents = useMemo(() => {
    if (shippingCountry !== 'US') return 0
    return items.reduce((sum, item) => {
      if (!isOriginal(item) && !isLimitedEdition(item)) return sum
      const price = priceForItem(item)
      if (!price || typeof price.unit_amount !== 'number') return sum
      return sum + Math.round(price.unit_amount * item.quantity * 0.5)
    }, 0)
  }, [items, shippingCountry, priceForItem])
  const hasMissingPrice = useMemo(() => {
    return items.some(
      (item) =>
        item.id &&
        (() => {
          const price = priceForItem(item)
          return !price || price.unit_amount == null
        })()
    )
  }, [items, priceForItem])

  const linePriceFor = (item) => {
    const price = priceForItem(item)
    if (!price || typeof price.unit_amount !== 'number') return null
    return { ...price, unit_amount: price.unit_amount * item.quantity }
  }

  const availabilityLabelForItem = (item) => {
    return getEditionLabel(item, availabilityForItem(item))
  }

  const isMailClubItem = (item) => {
    const category = String(item?.category || '').trim().toLowerCase()
    return category.includes('mail-club') || category.includes('mail club')
  }

  const canIncreaseQuantity = (item) => {
    if (isOpenEdition(item)) return true
    if (!isLimitedEdition(item)) return false
    if (availabilityLoading) return false

    const availability = availabilityForItem(item)
    if (!availability || typeof availability.available !== 'number') return false
    return item.quantity < availability.available
  }

  const resolveCheckoutErrorMessage = (message, code) => {
    if (!message || typeof message !== 'string') return 'Unable to start checkout. Please refresh and try again.'
    if ([
      'shipping_country_restricted',
      'gelato_country_unavailable',
      'gelato_quote_failed',
      'invalid_shipping_country',
    ].includes(code)) return message
    if (/Insufficient inventory/i.test(message)) {
      return 'Some items are no longer available. Please refresh the page and remove unavailable items from your cart before checking out.'
    }
    if (/Unable to resolve Stripe .* price/i.test(message)) {
      return 'A price could not be resolved for one or more items. Refresh the page or remove the affected item from your cart.'
    }
    if (/Gelato shipping is not available to this country/i.test(message)) {
      return 'Gelato shipping is not available to this country. Choose another destination.'
    }
    if (/Cart is empty/i.test(message)) {
      return 'Your cart is empty. Add items before checking out.'
    }
    if (/No item IDs provided/i.test(message)) {
      return 'One or more items in your cart are invalid. Please refresh the page and remove the affected items.'
    }
    return message
  }

  const checkout = async () => {
    setError('')
    setIsCheckingOut(true)

    try {
      if (needsGelatoAddress && (
        !shippingAddress.name.trim()
        || !shippingAddress.line1.trim()
        || !shippingAddress.city.trim()
        || (['US', 'CA'].includes(shippingCountry) && !shippingAddress.state.trim())
      )) {
        throw new Error('Enter the recipient, street, city, and state or province where required.')
      }

      const missing = items.find(
        (item) => !item.id
      )
      if (missing) {
        throw new Error(`Missing Stripe item ID for ${missing.title}`)
      }

      const unavailable = items.find((item) => isItemUnavailable(item))
      if (unavailable) {
        throw new Error('One or more items in your cart are unavailable. Please remove unavailable items before checking out.')
      }

      const lineItems = items.map((item) => ({
        id: item.priceId || item.id,
        quantity: item.quantity,
        itemId: item.id,
        title: item.title,
        size: item.size,
        category: item.category,
      }))

      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineItems,
          currency,
          shippingCountry,
          postalCode,
          shippingAddress: { ...shippingAddress, postalCode, country: shippingCountry },
          gelatoQuote: shippingQuote?.options?.find((option) => option.provider === 'gelato'),
        }),
      })

      if (!res.ok) {
        const payload = await res.json().catch(() => ({}))
        if (payload?.code === 'gelato_quote_changed' && payload.quote) {
          setShippingQuote(payload.quote)
        }
        throw new Error(resolveCheckoutErrorMessage(
          payload?.error || 'Unable to start checkout',
          payload?.code
        ))
      }

      const data = await res.json()
      rememberPendingCheckoutSession(data.sessionId)
      window.location.href = data.url
    } catch (e) {
      setError(resolveCheckoutErrorMessage(e.message))
      setIsCheckingOut(false)
    }
  }

  return (
    <>
      <Seo
        title="Your basket | linghux"
        description="Review artwork in your linghux basket before secure checkout."
        robots="noindex, follow"
      />
      <section className="cart-page">
      <div className="cart-wrap">
        <header>
          <h2>Your Basket</h2>
        </header>

        {items.length === 0 ? (
          <div className="cart-empty">
            <p>Your basket is empty.</p>
            <Link to="/artwork" className="button">Browse artwork</Link>
          </div>
        ) : (
          <div className="cart-layout">
            <div className="cart-main">
              <div className="cart-list">
              {items.map((item) => (
                <article className="cart-item-row" key={item.id}>
                  <div className="cart-item-image-wrap">
                    <img src={item.image} alt={item.title} className="cart-item-image" />
                    {isItemUnavailable(item) && (
                      <p className="cart-unavailable">This item is unavailable, please remove it from your cart</p>
                    )}
                  </div>
                  <div className="cart-item-body">
                    <h3>{item.title}</h3>
                    {item.size && (
                      <p className="cart-item-detail">Size: {item.size}</p>
                    )}
                    {isLimitedEdition(item) && (
                      <p className="cart-item-detail">{availabilityLabelForItem(item)}</p>
                    )}
                    {shippingCountry === 'US' && !isMailClubItem(item) && !isOpenEdition(item) && (
                      <p className="cart-item-tariff-note">
                        US tariff contribution: a 50% surcharge will be added at checkout. <Link to="/shipping">Info</Link>
                      </p>
                    )}
                    {!isOriginal(item) && (
                      <div className="cart-qty">
                        <button type="button" onClick={() => updateQuantity(item.id, item.quantity - 1)}>-</button>
                        <span>{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          disabled={!canIncreaseQuantity(item)}
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="cart-item-prices">
                    <span className="cart-item-unit-price">
                      <PriceText
                        itemId={item.id}
                        price={priceForItem(item)}
                        loading={pricesLoading}
                      />
                    </span>
                    <strong className="cart-item-line-price">
                      <PriceText
                        itemId={item.id}
                        price={linePriceFor(item)}
                        loading={pricesLoading}
                        missingLabel="—"
                      />
                    </strong>
                    <button type="button" className="cart-remove" onClick={() => removeItem(item.id)}>Remove</button>
                  </div>
                </article>
              ))}
              </div>
              <div className="cart-list-actions">
                <button type="button" className="link-subtle" onClick={clearCart}>Clear basket</button>
              </div>
            </div>

            <aside className="cart-summary">
              <h3>Summary</h3>
              <div className="cart-notice">
                Items in your basket are not reserved. Complete checkout to secure your artwork.
              </div>
              <div className="cart-summary-prices">
                <div className="cart-summary-row">
                  <span>Subtotal</span>
                  <strong>
                    {pricesLoading
                      ? 'Loading…'
                      : (hasMissingPrice ? PRICE_LABELS.unavailable : formatCurrency(subtotal, cartCurrency))}
                  </strong>
                </div>
                {usStudioTariffCents > 0 && (
                  <div className="cart-summary-row">
                    <span>US tariff contribution</span>
                    <strong>{formatCurrency(usStudioTariffCents, cartCurrency)}</strong>
                  </div>
                )}
              </div>
              <section className="cart-destination" aria-label="Shipping destination">
                <div className="cart-destination-fields">
                  <label className="cart-shipping-country">
                    <span>Country</span>
                    <select
                      value={shippingCountry}
                      onChange={(event) => {
                        const country = event.target.value
                        setShippingCountry(country)
                        setCurrency(country === 'CA' ? 'CAD' : 'USD')
                      }}
                    >
                      {SHIPPING_COUNTRIES.map(({ code, name }) => (
                        <option value={code} key={code}>
                          {name}{isRestrictedShippingCountry(code) ? ' (unavailable)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  {needsGelatoAddress && (
                    <label className="cart-shipping-country">
                      <span>Postal code</span>
                      <input
                        type="text"
                        value={postalCode}
                        onChange={(event) => setPostalCode(event.target.value)}
                        autoComplete="postal-code"
                        placeholder="Postal code"
                      />
                    </label>
                  )}
                </div>
                {needsGelatoAddress && !postalCode.trim() && (
                  <p className="cart-shipping-hint">Enter your postal code to see the Gelato shipping quote.</p>
                )}
                {needsGelatoAddress && (
                  <div className="cart-delivery-details">
                    <h4>Delivery details</h4>
                    <p>Required to prepare your Gelato shipment.</p>
                    <div className="cart-delivery-fields">
                      <label className="cart-shipping-country">
                        <span>Recipient</span>
                        <input
                          type="text"
                          autoComplete="name"
                          value={shippingAddress.name}
                          onChange={(event) => setShippingAddress((current) => ({
                            ...current,
                            name: event.target.value,
                          }))}
                        />
                      </label>
                      <label className="cart-shipping-country">
                        <span>Street address</span>
                        <input
                          type="text"
                          autoComplete="address-line1"
                          value={shippingAddress.line1}
                          onChange={(event) => setShippingAddress((current) => ({
                            ...current,
                            line1: event.target.value,
                          }))}
                        />
                      </label>
                      <label className="cart-shipping-country">
                        <span>City</span>
                        <input
                          type="text"
                          autoComplete="address-level2"
                          value={shippingAddress.city}
                          onChange={(event) => setShippingAddress((current) => ({
                            ...current,
                            city: event.target.value,
                          }))}
                        />
                      </label>
                      {['US', 'CA'].includes(shippingCountry) && (
                        <label className="cart-shipping-country">
                          <span>State / province</span>
                          <input
                            type="text"
                            autoComplete="address-level1"
                            value={shippingAddress.state}
                            onChange={(event) => setShippingAddress((current) => ({
                              ...current,
                              state: event.target.value,
                            }))}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}
              </section>
              {shippingQuoteLoading && <p className="cart-notice">Calculating shipping…</p>}
              {shippingQuote?.error && <p className="cart-error">{shippingQuote.error}</p>}
              {shippingQuote?.options?.length > 0 && (
                <section className="cart-shipping-quote" aria-label="Shipping rates">
                  <h4>Shipping</h4>
                  {shippingQuote.options.map((option) => (
                    <div className="cart-shipping-option" key={option.provider}>
                      <div className="cart-shipping-option-header">
                        <strong>{option.label}</strong>
                        {shippingQuote.options.length > 1 && (
                          <strong>
                            {option.amountCents == null
                              ? 'Quote required'
                              : formatCurrency(option.amountCents, option.currency)}
                          </strong>
                        )}
                      </div>
                      <span>{option.estimate}</span>
                    </div>
                  ))}
                  <div className="cart-shipping-total">
                    <span>Total shipping</span>
                    <strong>
                      {shippingTotalCents == null
                        ? 'Quote required'
                        : formatCurrency(shippingTotalCents, shippingCurrency)}
                    </strong>
                  </div>
                </section>
              )}
              <div className="cart-summary-actions">
                <button
                  type="button"
                  className="checkout-primary"
                  onClick={checkout}
                  disabled={
                    isCheckingOut
                    || items.some((it) => isItemUnavailable(it))
                    || shippingQuoteLoading
                    || (needsGelatoAddress && (
                      !shippingAddress.name.trim()
                      || !shippingAddress.line1.trim()
                      || !shippingAddress.city.trim()
                      || (['US', 'CA'].includes(shippingCountry) && !shippingAddress.state.trim())
                    ))
                    || !shippingQuote?.options?.length
                    || shippingQuote.options.some((option) => option.amountCents == null)
                  }
                >
                  {isCheckingOut ? 'Redirecting…' : 'Proceed to Secure Checkout'}
                </button>
              </div>
              <div className="trust-badges">
                <span className="trust-badge">Secure checkout</span>
              </div>
              {pricesError && <p className="cart-error">{pricesError}</p>}
              {availabilityError && <p className="cart-error">{availabilityError}</p>}
              {error && <p className="cart-error">{error}</p>}
            </aside>
          </div>
        )}
      </div>
      </section>
    </>
  )
}
