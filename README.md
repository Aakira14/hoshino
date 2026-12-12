# Hoshino — account foundation (v2)

This version removes every hard-coded/demo person. It adds real email + password registration, email confirmation, login, password reset, a real profile row, a real Explore directory, contact saving, and a shared sticker/avatar asset library.

## What works after Supabase is configured

- Create an account using a unique username, email and password.
- Receive a real email confirmation link from Supabase Auth.
- Sign in using email and password after confirming the email.
- Request a password reset.
- Have a `profiles` row created automatically by a database trigger.
- Discover other real registered Hoshino users in Explore.
- Add real users to your contacts list.
- Change your username and mood/status.
- Choose a profile picture from the uploaded character art or from the sticker catalogue.
- Browse the same sticker items that can be selected as profile pictures.

## What is deliberately not implemented yet

- Real message storage and real-time chat.
- End-to-end encryption.
- Actual sent/delivered/seen receipts.
- Disappearing message scheduling.
- A custom welcome email after email confirmation.
- User-uploaded profile images stored in Supabase Storage.

The dashboard contains truthful empty states instead of fabricated conversations or demo accounts. These remaining features are the next development milestones. Do not describe this build as a finished secure messenger yet.

## Requirements

- Node.js 20.9+ (an active LTS release is recommended)
- VS Code
- A Supabase project

## 1. Install packages

In the VS Code terminal, from this project folder:

```powershell
npm.cmd install
```

Use `npm.cmd` on Windows PowerShell if `npm` is blocked by the PowerShell execution policy.

## 2. Create a Supabase project

1. Open https://supabase.com/dashboard.
2. Sign in and create a new project named `hoshino`.
3. Choose a strong database password and keep it private.
4. Wait for the project to finish provisioning.
5. Open Project Settings -> API.
6. Copy the Project URL and the Publishable key. Do not copy or expose the `service_role` or secret key.

## 3. Configure local environment

1. In VS Code, open the project root folder (the one containing `package.json`).
2. Copy `.env.example`.
3. Rename the copy to `.env.local`.
4. Paste your Project URL after `NEXT_PUBLIC_SUPABASE_URL=`.
5. Paste your Publishable key after `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=`.
6. Save the file.

Example format (these are placeholders, not real credentials):

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key
```

Never add a Supabase `service_role` or secret key to `.env.local` with a `NEXT_PUBLIC_` prefix. Never commit `.env.local`.

## 4. Create the database tables and security policies

1. In Supabase, open SQL Editor.
2. Choose New query.
3. Open `supabase/migrations/0001_hoshino_profiles_and_contacts.sql` in VS Code.
4. Copy the entire file.
5. Paste it into the SQL Editor.
6. Click Run.
7. Confirm that it completes without an error.

The migration creates:
- `profiles` with case-insensitive unique usernames.
- `contacts` for the signed-in user's saved contacts.
- Row Level Security policies.
- A database trigger that creates a public profile when a Supabase Auth user is created.

Emails and passwords are not stored in the public profile table.

## 5. Configure email confirmation

1. In the Supabase dashboard, open Authentication -> Providers -> Email.
2. Make sure Email provider is enabled.
3. Keep email confirmation enabled.
4. Open Authentication -> URL Configuration.
5. Set Site URL to `http://localhost:3000` while testing locally.
6. Add `http://localhost:3000/auth/callback` to Redirect URLs.
7. Add `http://localhost:3000/auth/callback?next=/reset-password` to Redirect URLs.
8. Save the changes.

Supabase's built-in email service is intended for initial testing and has sending limits. For a real public launch, configure a custom SMTP provider.

### Optional: brand the confirmation email

The project includes `supabase/email-templates/confirm-signup.html` and `reset-password.html`.

1. In Supabase, open Authentication -> Email Templates.
2. Select Confirm signup.
3. Replace the template body with the contents of `confirm-signup.html`.
4. Set the subject to `Welcome to Hoshino — confirm your email`.
5. Select Reset Password and paste the contents of `reset-password.html`.
6. Save.

The confirmation template displays the username from signup metadata. It deliberately does not include the password.

## 6. Run Hoshino

After `.env.local` is filled in and saved:

```powershell
npm.cmd run dev
```

Open http://localhost:3000.

## 7. Test with your own account

1. Choose CREATE ACCOUNT.
2. Enter a username (3–20 lowercase letters, numbers or underscores).
3. Enter your email address.
4. Choose a password of at least 8 characters and confirm it.
5. Submit the form.
6. Open your inbox and click the Supabase confirmation link.
7. You should return to Hoshino.
8. Log in with your email and password.
9. Open Options and choose a profile picture from the shared sticker/avatar gallery.

Try a second real account using a different email address to test Explore and the contact list.

## Sticker assets

The uploaded `.webp` sheets are included under `public/stickers/packs/`. Individual sticker images were extracted into `public/stickers/items/` so the same image can be used in the avatar picker and sticker library.

The uploaded files named `.svg` were actually JPEG-encoded images. They have been copied to `public/avatars/` with `.jpg` extensions to match their real format.

Before publishing Hoshino publicly, make sure you have the rights to use and redistribute the uploaded character art and branded artwork.

## Common issues

### `Invalid API key`
Check that `.env.local` contains the correct Project URL and Publishable key. Restart `npm.cmd run dev` after changing environment variables.

### Sign-up says username already taken
Choose another username. The database compares usernames without case sensitivity.

### Confirmation email does not arrive
Check spam/junk, confirm Email provider and Confirm email are enabled, and check Supabase Auth logs. The default email service has low testing limits; configure custom SMTP for production.

### Login says email not confirmed
Open the most recent confirmation email and click its link. Then return to the login screen.

### Explore shows an error
Confirm that the SQL migration ran successfully and that the `profiles` and `contacts` tables are visible in the Supabase Table Editor.

### `npm` is blocked in PowerShell
Use `npm.cmd` instead of `npm`, e.g. `npm.cmd install`.

## Security notes

- Never email users their passwords. Supabase Auth manages password verification.
- Never expose the Supabase `service_role` or secret key in frontend code.
- The profile directory exposes only public profile fields (username, avatar path and mood); no email is selected from the profiles table.
- This milestone does not yet implement end-to-end encryption. Do not use it for sensitive private conversations until the messaging and security milestones are implemented and tested.
