# Our Unwritten Chapter

## Free-Tier Persistent Backend (Supabase PostgreSQL)

The Express backend (`server.ts`) runs immediately using a local file store (`data/store.json`). To persist admins, single-session passwords, viewing sessions, story configuration, Explore experiences, and audit logs across deployments on **Supabase's free tier**:

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query** and run `supabase/migrations/001_our_unwritten_chapter.sql`.
   - Creates `public.ouc_store_snapshot` with **Row Level Security enabled** and **no public policies** (browser clients cannot read or write the database directly).
3. In **Project Settings → API**, copy your **Project URL** and **service_role** secret key.
4. Set these server-side environment variables (never prefix `SUPABASE_SERVICE_ROLE_KEY` with `VITE_`):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_STORAGE_BUCKET` *(optional, defaults to `ouc-media`)*
5. Restart or redeploy the server. On first start with an empty Supabase table, it automatically seeds your existing local state (including your admin account, viewing sessions, and published Explore experiences).

### Free-Tier Limits (Supabase)
- **PostgreSQL database:** 500 MB
- **File storage:** 1 GB (50 MB max single upload)
- **Inactivity:** Free projects pause after 7 days of inactivity and can be resumed from the Supabase dashboard.

## Scripts
- `npm run dev` — Start Express + Vite dev server on port 3000
- `npm run typecheck` — Run TypeScript type checks
- `npm test` — Run backend security & Supabase adapter tests
- `npm run build` — Build frontend bundle
