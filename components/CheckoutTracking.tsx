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
import { trackCheckoutError, trackCheckoutOpen, trackSignInRequest } from "../lib/analytics";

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

const UNAVAILABLE = /temporarily unavailable|暂时无法购买/;

export function CheckoutTracking(): null {
  useEffect(() => {
    let pending: { moment: string; offer: string } | null = null;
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
      errored = false;
      trackCheckoutOpen(marks);
    };

    // The kit answers a checkout press inline: it swaps its status notice for
    // an "unavailable" message when the checkout route refuses or fails. That
    // answer is the checkout_error step — one per press.
    const observer = new MutationObserver(() => {
      if (!pending || errored) return;
      const notice = document.querySelector("[data-shipsite-checkout-notice]");
      if (notice && UNAVAILABLE.test((notice.textContent || "").trim())) {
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

  return null;
}
