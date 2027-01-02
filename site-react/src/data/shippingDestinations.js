export const SHIPPING_COUNTRY_CODES = Object.freeze(
  `AF AX AL DZ AS AD AO AQ AI AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO VG BN BG BF BI KH CM CA CV KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HM HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF KP MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS KR SS ES LK BL SH KN LC MF PM VC SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UM VI UG UA AE GB US UY UZ VA VE VN VU WF EH YE ZM ZW`.split(' ')
)

export const RESTRICTED_SHIPPING_COUNTRY_CODES = Object.freeze([
  'BY',
  'CU',
  'IR',
  'KP',
  'RU',
  'SD',
  'SY',
  'BH',
  'HT',
  'IQ',
  'IL',
  'KW',
  'LB',
  'LY',
  'SO',
  'AE',
  'YE',
])

const countryCodeSet = new Set(SHIPPING_COUNTRY_CODES)
const restrictedCountryCodeSet = new Set(RESTRICTED_SHIPPING_COUNTRY_CODES)
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })

export const SHIPPING_COUNTRIES = Object.freeze(
  SHIPPING_COUNTRY_CODES
    .map((code) => ({ code, name: code === 'US' ? 'United States' : countryNames.of(code) }))
    .sort((a, b) => a.name.localeCompare(b.name))
)

export function isShippingCountryCode(countryCode) {
  return countryCodeSet.has(String(countryCode || '').trim().toUpperCase())
}

export function isRestrictedShippingCountry(countryCode) {
  return restrictedCountryCodeSet.has(String(countryCode || '').trim().toUpperCase())
}

export function shippingCountryName(countryCode) {
  const code = String(countryCode || '').trim().toUpperCase()
  return isShippingCountryCode(code) ? countryNames.of(code) : code
}
