export function quoteToFen(value: string) {
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(value)) return 0;
  const [yuan = '', fraction = ''] = value.split('.');
  return Number(yuan) * 100 + Number(fraction.padEnd(2, '0'));
}
