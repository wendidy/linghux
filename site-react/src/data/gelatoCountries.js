export const GELATO_COUNTRY_CODES = Object.freeze(
  `AF AX AL DZ AS AD AO AI AG AR AM AW AU AT AZ BS BH BD BB BE BZ BJ BM BT BO BQ BA BW BR IO BN BG BF KH CM CA CV KY TD CL CN CO KM CG CD CK CR HR CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HN HK HU IS IN ID IQ IE IL IT CI JM JP JE JO KZ KE KI KW KG LA LV LB LS LR LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU MK NO OM PK PW PA PG PY PE PH PN PL PT PR QA MD RE RO RW KN LC PM WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK VC SH MF SR SE CH TW TJ TZ TH TL TG TO TT TN TR TM TC TV UG UA AE GB VI UY US UZ VU VA VE VN VG WF YE ZM ZW`.split(' ')
)

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })

export const GELATO_COUNTRIES = Object.freeze(
  GELATO_COUNTRY_CODES.map((code) => ({
    code,
    name: code === 'US' ? 'United States' : countryNames.of(code),
  }))
)

const gelatoCountryCodeSet = new Set(GELATO_COUNTRY_CODES)

export function isGelatoCountryCode(country) {
  return gelatoCountryCodeSet.has(String(country || '').trim().toUpperCase())
}
