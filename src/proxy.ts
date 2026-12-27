import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const protectedRoutes = ["/tenant-dashboard", "/admin"];

function isProtectedPath(pathname: string) {
  return protectedRoutes.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!isProtectedPath(request.nextUrl.pathname)) return response;
  if (!url || !anonKey) {
    return new NextResponse("Authentication is temporarily unavailable.", {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user }, error: authError,
  } = await supabase.auth.getUser();
  response.headers.set("Cache-Control", "private, no-store");
  function redirectWithSession(url: URL) {
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }

  const unavailable = () => {
    const result = new NextResponse("Account checks are temporarily unavailable. Please refresh to retry.", {
      status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "15" },
    });
    for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
    return result;
  };
  if (authError && (authError.status === 429 || (authError.status ?? 0) >= 500 || authError.name === "AuthRetryableFetchError")) return unavailable();
  if (!user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", request.nextUrl.pathname);
    return redirectWithSession(loginUrl);
  }

  if (!user.email_confirmed_at) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", request.nextUrl.pathname);
    loginUrl.searchParams.set("error", "email_not_confirmed");
    return redirectWithSession(loginUrl);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) return unavailable();
  const isAdminRoute = request.nextUrl.pathname.startsWith("/admin");
  const isProviderRoute =
    request.nextUrl.pathname.startsWith("/tenant-dashboard");
  const hasRequiredRole = isAdminRoute
    ? profile?.role === "admin"
    : isProviderRoute && profile?.role === "provider";

  if (!hasRequiredRole) {
    return redirectWithSession(new URL("/", request.url));
  }

  return response;
}

export const config = {
  matcher: ["/tenant-dashboard/:path*", "/admin/:path*"],
};
