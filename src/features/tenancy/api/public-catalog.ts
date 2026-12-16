import "server-only";
import { cache } from "react";
import * as queries from "./queries";

// Billing eligibility changes at Manila midnight or on administrator verification,
// including decisions made in the separate admin app. Recheck anonymous RLS on
// every request; only deduplicate within that render, never reuse authorization
// results across requests via the shared data cache.
export const getPublishedBusinessCards = cache(queries.getPublishedBusinessCards);
export const getPublishedBusiness = cache(queries.getPublishedBusiness);
export const getPublishedBusinessServices = cache(queries.getPublishedBusinessServices);
