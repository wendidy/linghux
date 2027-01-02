import { shippingCountryName } from '../../data/shippingDestinations.js'

const SUPPORT_EMAIL = 'linghuxiaolhx@gmail.com'

export function restrictedShippingMessage(countryCode) {
  return `We cannot ship to ${shippingCountryName(countryCode)}. For questions, email ${SUPPORT_EMAIL}.`
}

export function gelatoUnavailableMessage(countryCode, hasStudioItems) {
  const country = shippingCountryName(countryCode)
  if (hasStudioItems) {
    return `Gelato cannot ship open edition prints to ${country}. Originals and limited edition prints may still ship there. Remove the open edition prints to continue with studio items, or choose a Gelato-supported country. Questions? Email ${SUPPORT_EMAIL}.`
  }
  return `Gelato cannot ship open edition prints to ${country}. Choose a Gelato-supported country or email ${SUPPORT_EMAIL} with questions.`
}

export function gelatoQuoteFailureMessage(countryCode, hasStudioItems) {
  const country = shippingCountryName(countryCode)
  const studioNote = hasStudioItems
    ? ' Studio items may still be available to this destination.'
    : ''
  return `We could not calculate Gelato shipping to ${country}. Check the postal code and try again.${studioNote} For help, email ${SUPPORT_EMAIL}.`
}
