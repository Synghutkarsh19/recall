import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";

const http = httpRouter();

const ALLOWED_MOBILE_PREFIXES = [
  "reeltoknowledge://",
  "exp+reel-to-knowledge://",
];

http.route({
  path: "/oauth/mobile-return",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const incomingUrl = new URL(request.url);
    const requestedReturn = incomingUrl.searchParams.get("returnTo") ?? "";
    const baseReturn = ALLOWED_MOBILE_PREFIXES.some((prefix) =>
      requestedReturn.startsWith(prefix)
    )
      ? requestedReturn
      : "reeltoknowledge://oauth";

    const targetUrl = new URL(baseReturn);
    // @convex-dev/auth v2 sends convexAuthCode / convexAuthError on redirects.
    const code =
      incomingUrl.searchParams.get("convexAuthCode") ??
      incomingUrl.searchParams.get("code");
    const error =
      incomingUrl.searchParams.get("convexAuthError") ??
      incomingUrl.searchParams.get("error");

    if (code) {
      targetUrl.searchParams.set("convexAuthCode", code);
    }
    if (error) {
      targetUrl.searchParams.set("convexAuthError", error);
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: targetUrl.toString(),
      },
    });
  }),
});

export default http;
