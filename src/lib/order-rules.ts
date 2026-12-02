const agentTransitions: Record<string, string> = {
  accepted: "picked",
  picked: "out_for_delivery",
  out_for_delivery: "delivered",
};

export function canAgentAdvanceStatus(currentStatus: string, nextStatus: string) {
  return agentTransitions[currentStatus] === nextStatus;
}

export function isCouponExpired(expiresAt: string | null, now: Date = new Date()) {
  if (!expiresAt) return false;
  const expiration = Date.parse(expiresAt);
  return !Number.isFinite(expiration) || expiration <= now.getTime();
}

export function recognizedOrderRevenue(order: {
  status: string;
  total: number | string;
  wallet_used: number | string;
}) {
  if (order.status === "cancelled") return 0;
  return Number(order.total) + Number(order.wallet_used);
}