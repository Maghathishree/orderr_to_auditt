export function rupeesInputToPaisa(input: string | number): number {
  if (typeof input === 'number') {
    return Math.round(input * 100);
  }
  const clean = String(input ?? '').trim().replace(/₹/g, '').replace(/,/g, '');
  const num = Number(clean);
  if (Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

export function displayQtyToMilli(displayVal: string | number, unitScaleToBase: number): number {
  const num = Number(displayVal);
  if (Number.isNaN(num)) return 0;
  return Math.round(num * unitScaleToBase * 1000);
}

export function milliToDisplayNumberString(milli: number, unitScaleToBase: number): string {
  const val = Number(milli ?? 0) / (1000 * unitScaleToBase);
  return Number.isInteger(val) ? String(val) : val.toFixed(3).replace(/\.?0+$/, '');
}

export function computeBps(taxablePaisa: number, bps: number): number {
  return Math.round((Number(taxablePaisa) * Number(bps)) / 10000);
}

export function divideRoundHalfUp(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.round(Number(numerator) / Number(denominator));
}

export function computeWeightedAvgRatePerDisplay(stockValuePaisa: number, onHandMilli: number, unitScaleToBase: number): number {
  if (onHandMilli <= 0) return 0;
  const displayUnits = onHandMilli / (1000 * unitScaleToBase);
  if (displayUnits <= 0) return 0;
  return Math.round(stockValuePaisa / displayUnits);
}

export function computeLineCostFromMilli(qtyMilli: number, unitScaleToBase: number, ratePaisaPerDisplay: number): number {
  const displayUnits = Number(qtyMilli) / (1000 * Number(unitScaleToBase));
  return Math.round(displayUnits * Number(ratePaisaPerDisplay));
}

export function splitFullCartonsAndLoose(totalPackets: number, packetsPerCarton: number) {
  const pkts = Math.max(0, Math.trunc(totalPackets));
  const ctnSize = Math.max(1, Math.trunc(packetsPerCarton));
  const fullCartons = Math.floor(pkts / ctnSize);
  const loosePackets = pkts % ctnSize;
  return { fullCartons, loosePackets };
}
