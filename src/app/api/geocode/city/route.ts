import { NextResponse } from "next/server";
import { clientAddress, limitRequest } from "@/server/rate-limit";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";

  if (query.length < 2 || query.length > 100) {
    return NextResponse.json({ results: [] }, { status: 400 });
  }

  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    addressdetails: "1",
    featuretype: "city",
    limit: "5",
  });

  const blocked = await limitRequest("geocode", clientAddress(request.headers))
    ?? await limitRequest("nominatim", "global");
  if (blocked) return blocked;
  try {
    const response = await fetch(`${NOMINATIM_URL}?${params.toString()}`, {
      headers: {
        "Accept-Language": "en",
        "User-Agent": "Ameliea city selector/1.0 (https://ameliea.com)",
      },
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 3600 },
    });

    if (!response.ok) {
      return NextResponse.json(
        { message: "The location service is temporarily unavailable." },
        { status: 502 },
      );
    }

    return NextResponse.json(await response.json());
  } catch {
    return NextResponse.json(
      { message: "The location service is temporarily unavailable." },
      { status: 502 },
    );
  }
}
