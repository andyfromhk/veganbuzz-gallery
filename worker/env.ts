export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  EMAIL: SendEmail;
  ASSETS: Fetcher;
  /** Your login to /admin (a secret). */
  ADMIN_PASSWORD: string;
  /** Signs logins, gallery access and media links (a secret). */
  SESSION_SECRET: string;
  /** Where the gallery is reachable, e.g. https://gallery.veganbuzz.com.au. */
  PUBLIC_URL: string;
  FROM_EMAIL: string;
  FROM_NAME: string;
}
