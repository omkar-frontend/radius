import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { BlobField } from '@/components/art/blob-field';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { browserTimezone } from '@/context/auth';
import { supabase } from '@/lib/supabase';

/**
 * Sign-in and sign-up go straight to Supabase Auth from the browser. Our API is
 * never in this path -- it has no idea what a password is. Once a session
 * exists, onAuthStateChange in AuthProvider swaps the whole app over.
 */
export function AuthPage() {
  const [mode, setMode] = React.useState('signin');
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const displayName = String(form.get('displayName') ?? '').trim();

    setBusy(true);
    setNotice(null);

    // display_name and timezone ride along in user_metadata; the
    // on_auth_user_created trigger reads them to seed gym.profiles.
    const { data, error } =
      mode === 'signin'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            options: {
              data: {
                display_name: displayName || email.split('@')[0],
                timezone: browserTimezone(),
              },
            },
          });

    setBusy(false);

    if (error) {
      toast.error(error.message);
      return;
    }

    // With "Confirm email" on, sign-up returns no session yet.
    if (!data.session) {
      setNotice('Account created. Check your inbox for the confirmation link, then sign in.');
      return;
    }

    toast(mode === 'signin' ? 'Welcome back 🌻' : 'Your garden is planted 🌱');
  };

  return (
    <div className="relative grid min-h-dvh place-items-center px-4 py-10">
      <BlobField />

      <div className="absolute top-5 right-5">
        <ThemeToggle />
      </div>

      <div className="grid w-full max-w-4xl items-center gap-10 md:grid-cols-[1.1fr_1fr]">
        {/* the welcome half */}
        <div className="animate-rise space-y-5 text-center md:text-left">
          <span className="inline-block animate-sway text-6xl leading-none select-none">🌻</span>
          <h1 className="font-display text-5xl leading-[1.05] font-bold text-balance sm:text-6xl">
            Show up.
            <br />
            <span className="text-primary">Let the days</span> add up.
          </h1>
          <p className="mx-auto max-w-sm text-pretty text-base text-muted-foreground md:mx-0">
            Walk through the door and your day is marked. No forms, no photos,
            no streak police - just your location quietly saying <em>you were here</em>.
          </p>
          <div className="flex flex-wrap justify-center gap-2 md:justify-start">
            {['pin your gym', 'walk in', 'a flower opens'].map((step, i) => (
              <span
                key={step}
                className="rounded-full bg-card/70 px-3 py-1 text-xs font-bold text-muted-foreground backdrop-blur"
              >
                {i + 1}. {step}
              </span>
            ))}
          </div>
        </div>

        {/* the form half */}
        <div className="card-soft animate-rise rounded-xl p-6" style={{ animationDelay: '0.1s' }}>
          <Tabs value={mode} onValueChange={(v) => { setMode(v); setNotice(null); }}>
            <TabsList className="mb-5 w-full">
              <TabsTrigger value="signin" className="flex-1">Sign in</TabsTrigger>
              <TabsTrigger value="signup" className="flex-1">Join</TabsTrigger>
            </TabsList>

            <form onSubmit={submit} className="space-y-4">
              <TabsContent value="signup" className="m-0 space-y-2">
                <Label htmlFor="displayName">What should we call you?</Label>
                <Input id="displayName" name="displayName" placeholder="Sunny" maxLength={60} autoComplete="nickname" />
              </TabsContent>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" name="email" type="email" required placeholder="you@example.com" autoComplete="email" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password" name="password" type="password" required minLength={6}
                  placeholder="at least 6 characters"
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                />
              </div>

              {notice && (
                <p className="rounded-2xl bg-butter/25 px-4 py-3 text-sm font-semibold text-pretty">
                  📮 {notice}
                </p>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}
                {mode === 'signin' ? 'Let me in' : 'Plant my garden'}
              </Button>
            </form>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
