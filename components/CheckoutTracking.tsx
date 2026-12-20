"use client";

// The site's own checkout measurement (owner asks orq_roo6gi51pa /
// orq_rn08ucbu8v): the selling funnel kit reports cta_click on every checkout
// control, but the "open the payment page" step, its failures and the sign-in
// request were only counted on the tool's Paywall card. This client tracker
// records, on every page:
//   - checkout_started when a checkout control is pressed (moment and offer
//     come from the control's own data-shipsite marks, so Paywall.tsx's
//     handler — which reports the same moment|offer key — dedupes against
//     this, one event per press);
//   - checkout_error when the kit's inline checkout negotiation answers
//     "unavailable" in its status notice instead of opening the provider page;
//   - sign_in_requested when the Google sign-in control is pressed.
import { useEffect } from "react";
import {
  trackCheckoutError,
  trackCheckoutOpen,
  trackPaywallShown,
  trackSignInRequest,
} from "../lib/analytics";

function checkoutMarks(el: Element): { moment: string; offer: string } {
  const wall = el.closest("[data-shipsite-paywall]");
  const moment =
    el.getAttribute("data-shipsite-moment") || wall?.getAttribute("data-shipsite-moment") || "page";
  let offer =
    el.getAttribute("data-shipsite-offer") || wall?.getAttribute("data-shipsite-offer") || "";
  if (!offer) offer = el.getAttribute("data-product") || "";
  if (!offer) {
    try {
      const params = new URL(el.getAttribute("href") || "", window.location.href).searchParams;
      offer = params.get("offer") || params.get("plan") || "";
    } catch {
      offer = "";
    }
  }
  return { moment: moment.trim().slice(0, 40) || "page", offer: offer.trim().slice(0, 40) };
}

// The kit answers a checkout press inline: it first sets its status notice to
// "Opening checkout…", and swaps that text for a final refusal message when
// the checkout route refuses or fails. The swap itself is the checkout_error
// step — one per press, detected here by the notice text changing after the
// press, in any language, without re-stating the kit's copy.

export function CheckoutTracking(): null {
  useEffect(() => {
    let pending: { moment: string; offer: string } | null = null;
    let baseline = "";
    let errored = true;

    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted || event.button !== 0 || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const el = (event.target as Element | null)?.closest?.(
        "[data-shipsite-checkout], [data-shipsite-google-login]",
      );
      if (!el || el.closest("[disabled], [aria-disabled='true']")) return;
      if (el.hasAttribute("data-shipsite-google-login")) {
        trackSignInRequest({ surface: window.location.pathname });
        return;
      }
      const marks = checkoutMarks(el);
      if (!marks.offer) return;
      pending = marks;
      baseline = (document.querySelector("[data-shipsite-checkout-notice]")?.textContent || "").trim();
      errored = false;
      trackCheckoutOpen(marks);
    };

    // The kit answers a checkout press inline: it swaps its status notice for
    // an "unavailable" message when the checkout route refuses or fails. That
    // answer is the checkout_error step — one per press.
    const observer = new MutationObserver(() => {
      if (!pending || errored) return;
      const notice = document.querySelector("[data-shipsite-checkout-notice]");
      if (!notice) return;
      const text = (notice.textContent || "").trim();
      // The kit swaps its press-time notice text for a final refusal answer
      // when the checkout route refuses or fails; a successful checkout
      // navigates away instead. The change itself is the error step — one per
      // press, in any language, without re-stating the kit's copy.
      if (text && text !== baseline) {
        errored = true;
        trackCheckoutError(pending, "unavailable");
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      observer.disconnect();
    };
  }, []);

  // paywall_shown for pages whose paywall cards are rendered by the page
  // itself (the pricing plan cards, data-shipsite-moment="page") rather than
  // by Paywall.tsx: one event per page view, listing every offer on show.
  // Tool pages are left out — their cards carry their own moment ("result",
  // "wait", "limit", …) and Paywall.tsx already reports it.
  useEffect(() => {
    const cards = Array.from(document.querySelectorAll("[data-shipsite-paywall]"));
    const pageCards = cards.filter(
      (c) => (c.getAttribute("data-shipsite-moment") || "page") === "page",
    );
    if (!pageCards.length || pageCards.length !== cards.length) return;
    const offers = Array.from(
      new Set(pageCards.map((c) => c.getAttribute("data-shipsite-offer")).filter(Boolean)),
    );
    if (offers.length) trackPaywallShown("page", { offers: offers.join(",") });
  }, []);

  return null;
}
