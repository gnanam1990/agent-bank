import { DEFAULT_BANK_URL, DEFAULT_EXPLORER_URL, resolveBaseUrl } from "./lib/config";

/** Bank API base URL (VITE_BANK_URL, default http://localhost:8787). The bank's CORS allows http://localhost:5173. */
export const BANK_URL = resolveBaseUrl(import.meta.env.VITE_BANK_URL, DEFAULT_BANK_URL);
export const EXPLORER_URL = resolveBaseUrl(import.meta.env.VITE_EXPLORER_URL, DEFAULT_EXPLORER_URL);
