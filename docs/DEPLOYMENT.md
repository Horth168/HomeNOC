# Publish the app

Do [SUPABASE-SETUP.md](SUPABASE-SETUP.md) up to step 3 first.

## Vercel

1. Sign in at [vercel.com](https://vercel.com) with GitHub.
2. Choose **Add New, Project** and import the `HomeNOC` repository.
3. Leave **Root Directory** at the top folder. `vercel.json` already sets the build.
4. Under **Environment Variables** add:

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | your project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | your publishable key |

5. Press **Deploy**.
6. Copy the address and finish [step 4 of the Supabase guide](SUPABASE-SETUP.md#4-set-the-addresses).

These values are built into the app. If you change them, redeploy. Every push to `main` publishes a new version. Installed apps show **A new version is ready**.

## Your own domain

Add it under the project's **Domains**, then change the Site URL and Redirect URL in Supabase to match.

A Supabase address that does not end in `.supabase.co` must also be added to `connect-src` in `vercel.json`, or the browser blocks it.

## Check it

- Sign in, sign out, and sign in again.
- Ask for a password reset and open the link.
- Open `/devices` directly. It must load, not show an error page.
- Add it to your phone and open it from the icon.
