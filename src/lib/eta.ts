type P = { lat: number; lng: number };
const km = (a: P, b: P) => {
  const r = Math.PI / 180, x = (b.lat - a.lat) * r, y = (b.lng - a.lng) * r;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(y / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const SPEED_KMH = 20, PICKUP_SECS = 120;

export function etaSeconds(rider: P | null, status: string, rest: any, drop: any): number | null {
  if (status === 'DELIVERED') return 0;
  if (!rider || status === 'CANCELLED' || rest.lat == null || drop.lat == null) return null;
  const toDrop = km(rider, drop);
  const d = status === 'PICKED_UP' ? toDrop : km(rider, rest) + km(rest, drop);
  return Math.round((d / SPEED_KMH) * 3600) + (status === 'PICKED_UP' ? 0 : PICKUP_SECS);
}