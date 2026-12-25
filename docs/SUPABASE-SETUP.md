# Create the database

Supabase's free plan is enough. Check the current limits on [supabase.com/pricing](https://supabase.com/pricing). When this was written it allowed two active projects and 500 MB of database each, and paused a project after about a week without use. The agent's uploads count as use.

## 1. Create a project

1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and choose **New project**.
2. If you already have two active free projects, pause one you do not need, or upgrade.
3. Name it `homenoc`, pick the region nearest you, and let it create a strong database password. Keep that password in your password manager. HomeNOC does not need it.

## 2. Create the tables

Open **SQL Editor**. For each file below, **in this order**, start a new query, paste the whole file, and press **Run**. Wait for success before the next one.

1. `supabase/migrations/20261224000001_schema.sql`
2. `supabase/migrations/20261224000002_security.sql`
3. `supabase/migrations/20261224000003_functions.sql`
4. `supabase/migrations/20261224000004_scheduler_realtime.sql`
5. `supabase/migrations/20261224000005_speed_tests.sql`
6. `supabase/migrations/20261224000006_local_speed_tests.sql`

If the fourth one says that pg_cron is unavailable, turn on **pg_cron** under Database, Extensions, and run that file again.

## 3. Copy two values

Under **Project Settings, API Keys** and the project's connection details, copy:

- the project URL, like `https://abcd.supabase.co`
- the **publishable** key

You need both for the app and for the agent. Never use the secret or `service_role` key.

## 4. Set the addresses

After [publishing the app](DEPLOYMENT.md), open **Authentication, URL Configuration**:

- **Site URL:** your app address, like `https://homenoc.vercel.app`
- **Redirect URLs:** the same address followed by `/reset-password`

Without this, password reset links open the wrong page.

## 5. Create your account, then close the door

1. Open the app and create your account.
2. In Supabase, open the sign-in settings under **Authentication** and turn off new user sign-ups. The app then hides **Create an account** by itself.

Each user sees only their own networks, even if sign-ups stay on. Turning them off keeps strangers from filling your free database.

## Check it

In **Database, Tables**, every HomeNOC table should show Row Level Security as enabled. In **Advisors**, look for security errors.

## Phone notifications (optional)

1. Apply all migrations, then deploy the function: `supabase functions deploy notify`. `supabase/config.toml` turns off its login check, because the database calls it with its own token.
2. In the SQL editor, enter your two addresses and start it once. The first call creates its keys:

```sql
update private.push_config set function_url = 'https://YOUR-PROJECT.supabase.co/functions/v1/notify', app_url = 'https://YOUR-APP';
select net.http_post(url := function_url, headers := jsonb_build_object('content-type', 'application/json', 'x-push-token', token), body := '{}') from private.push_config;
```

3. Open the app, go to **Settings**, turn on **Alerts on this device** and choose **Send a test**.
