export function amount(paise: number) {
  return (
    '₹' +
    (paise / 100).toLocaleString('en-IN', {
      minimumFractionDigits: paise % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  )
}

// Keep the calculation in integer paise and hundredths of a percent.
function hundredths(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function offer(price: string, discount: string) {
  if (!price && !discount) return null
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(price))
    throw Error('Enter an original price with up to two decimal places.')
  if (discount && (!/^\d{1,3}(\.\d{1,2})?$/.test(discount) || hundredths(discount) > 10000))
    throw Error('Use a discount between 0 and 100% with up to two decimal places.')
  const original = hundredths(price)
  const rate = hundredths(discount)
  const final = Math.round((original * (10000 - rate)) / 10000)
  if (rate && final === original) throw Error('This discount saves less than one paise.')
  return { original, final, savings: original - final, percent: rate / 100 }
}
