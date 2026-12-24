export type Position = [number, number];
export function coordinates(venue: Record<string, unknown> | undefined): Position | undefined {
  const lat = venue?.latitude,
    lon = venue?.longitude;
  if (typeof lat === "number" && typeof lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return [lat, lon];
}

export function winSeries(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((point) => {
    const v = point?.homeWinPercentage;
    if (v == null || v === "" || !Number.isFinite(+v) || +v < 0 || +v > 100) return [];
    return [+v > 1 ? +v / 100 : +v];
  });
}
