"use client";

// The account screen: session, plan, this month's remaining cloud refine
// jobs and the allowance reset — with the cancel link for a paid plan.
// Signs in with Google through this site's own Worker.
import { useEffect, useState } from "react";
import { uiStringsFor, fmt } from "../../lib/ui-strings";

type Me = {
  signed_in?: boolean;
  email?: string;
  tier?: string;
  billing_period?: string;
  renews_at?: string | null;
};
type PlanInfo = { tier?: string; cloud_refine_limit?: number; cloud_refine_remaining?: number };

function nextResetLabel(): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return next.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}

function shownDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}

function planName(tier: string | undefined): string {
  if (!tier || tier === "free") return "Free";
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

export function AccountPanel({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [signinError, setSigninError] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("signin") === "error") setSigninError(true);
    let alive = true;
    Promise.allSettled([
      fetch("/api/auth/me", { headers: { accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/pay/plan", { headers: { accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ]).then(([a, b]) => {
      if (!alive) return;
      const meValue = a.status === "fulfilled" ? (a.value as Me | null) : null;
      setMe(meValue);
      setPlan(b.status === "fulfilled" ? (b.value as PlanInfo | null) : null);
      setLoaded(true);
      if (a.status === "rejected" && b.status === "rejected") setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const signedIn = me?.signed_in === true;
  const tier = me?.tier ?? "free";
  const paid = tier !== "free";
  const period = me?.billing_period === "year" ? t.accountPeriodYear : t.accountPeriodMonth;

  return (
    <div className="account-panel">
      <h2>{t.accountPanelTitle}</h2>
      {failed ? <p className="status bad">{t.accountPanelError}</p> : null}
      {signinError ? <p className="status bad">{t.accountSigninError}</p> : null}
      {!loaded && !failed ? <p className="status">{t.accountLoading}</p> : null}
      {loaded && signedIn ? (
        <>
          <dl className="account-grid">
            <div>
              <dt>{t.accountEmailLabel}</dt>
              <dd>{me?.email}</dd>
            </div>
            <div>
              <dt>{t.accountPlanLabel}</dt>
              <dd>{paid ? `${planName(tier)} (${period})` : t.accountPlanFree}</dd>
            </div>
            {paid && plan ? (
              <div>
                <dt> </dt>
                <dd>{fmt(t.accountJobsLabel, plan.cloud_refine_remaining ?? 0, plan.cloud_refine_limit ?? 0)}</dd>
              </div>
            ) : null}
            {paid ? (
              <div>
                <dt> </dt>
                <dd>{fmt(t.accountResetsLabel, nextResetLabel())}</dd>
              </div>
            ) : null}
            {paid && me?.renews_at ? (
              <div>
                <dt> </dt>
                <dd>{fmt(t.accountRenewsLabel, shownDate(me.renews_at))}</dd>
              </div>
            ) : null}
          </dl>
          <div className="account-actions">
            {paid ? (
              <a className="btn-outline" href="/api/pay/portal">
                {t.accountCancelLink}
              </a>
            ) : null}
            <a className="linklike" href="/api/auth/logout?return_to=%2Faccount%2F">
              {t.accountSignOut}
            </a>
          </div>
        </>
      ) : null}
      {loaded && !signedIn && !failed ? (
        <>
          <h3>{t.accountSignedOutTitle}</h3>
          <p className="account-out-note">{t.accountSignedOutNote}</p>
          <a
            className="btn-primary"
            data-shipsite-google-login
            href="/api/auth/google/start?return_to=%2Faccount%2F"
          >
            {t.accountSignIn}
          </a>
        </>
      ) : null}
    </div>
  );
}
