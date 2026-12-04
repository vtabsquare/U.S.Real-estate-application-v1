export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  let cls = "badge badge-neutral";

  if (
    normalized === "active" ||
    normalized === "auction_active" ||
    normalized === "auction_won" ||
    normalized === "auction won" ||
    normalized === "approved_for_listing" ||
    normalized === "approved_for_negotiation" ||
    normalized === "acquired" ||
    normalized === "completed" ||
    normalized === "offer_accepted" ||
    normalized === "sold" ||
    normalized === "allow" ||
    normalized === "allowed" ||
    normalized === "success"
  ) {
    cls = "badge badge-emerald";
  } else if (
    normalized === "submitted" ||
    normalized === "under_review" ||
    normalized === "information_requested" ||
    normalized === "offer_sent" ||
    normalized === "scheduled" ||
    normalized === "awaiting_seller_decision" ||
    normalized === "paused" ||
    normalized === "under_contract" ||
    normalized === "pending" ||
    normalized === "provisional_win" ||
    normalized === "contract_sent" ||
    normalized === "closing_in_progress"
  ) {
    cls = "badge badge-amber";
  } else if (
    normalized === "rejected" ||
    normalized === "offer_rejected" ||
    normalized === "withdrawn" ||
    normalized === "cancelled" ||
    normalized === "no_sale" ||
    normalized === "auction_closed" ||
    normalized === "auction closed" ||
    normalized === "suspended" ||
    normalized === "deny" ||
    normalized === "denied" ||
    normalized === "failed" ||
    normalized === "error"
  ) {
    cls = "badge badge-danger";
  }

  return (
    <span className={cls}>
      <span className="badge-dot" aria-hidden="true" />
      <span>{status.replace(/_/g, " ")}</span>
    </span>
  );
}
