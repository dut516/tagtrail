'use strict';
// Pro configuration. Fill POLAR_BENEFIT_ID and BUY_URL after creating the Polar product
// ("Tagtrail Pro", $9 one-time, license-key benefit, 3 activations). Until then Pro can't be bought.
module.exports = {
  POLAR_API: 'https://api.polar.sh/v1/customer-portal/license-keys',
  POLAR_ORG_ID: '3031b68f-a5f1-45ee-a9b0-b52cd7c13f12',
  POLAR_BENEFIT_ID: 'REPLACE_WITH_POLAR_BENEFIT_ID',
  BUY_URL: 'REPLACE_WITH_POLAR_CHECKOUT_LINK',
  PRICE_LABEL: '$9',
  LICENSE_GRACE_DAYS: 30,
  LICENSE_RECHECK_DAYS: 7,
  SOURCE_URL: 'https://github.com/dut516/tagtrail',
};
