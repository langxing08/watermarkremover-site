// Refund & cancellation policy — legal document page.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import LegalDoc from "../site/LegalDoc";
import type { NativeRouteProps } from "./registry";

export default function RefundPolicyPage({ route, content, config }: NativeRouteProps) {
  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <LegalDoc content={content} />
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
