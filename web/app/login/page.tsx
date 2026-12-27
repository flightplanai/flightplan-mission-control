"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { api, ApiError, getToken } from "@/lib/api";
import { getAuthStatus, login, nextPathFromLocation } from "@/lib/auth";
import { errorMessage } from "@/lib/format";
import { Alert, Button, Field, Input } from "@/components/ui";
import { AuthLayout } from "@/components/AuthLayout";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [localDisabled, setLocalDisabled] = useState(false);

  useEffect(() => {
    document.title = "Sign in · FlightPlan Mission Control";
    let cancelled = false;
    (async () => {
      const next = nextPathFromLocation();
      if (getToken()) {
        try {
          await api.auth.me({ noRedirectOn401: true });
          if (!cancelled) {
            router.replace(next);
            return;
          }
        } catch (err) {
          if (!(err instanceof ApiError)) {
            // API unreachable: still show the form so the user sees the real error on submit.
          }
        }
      }
      try {
        const status = await getAuthStatus();
        if (cancelled) return;
        if (status.setup_required) {
          router.replace("/setup");
          return;
        }
        setLocalDisabled(status.local_enabled === false);
      } catch (err) {
        if (!cancelled) setNotice(errorMessage(err, "Could not check the instance status."));
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login({ email: trimmedEmail, password });
      router.replace(nextPathFromLocation());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError("That email and password combination is not valid.");
      } else {
        setError(errorMessage(err, "Could not sign in."));
      }
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Use your local Mission Control account. Sessions are bearer tokens stored in this browser only."
      footer={
        <p>
          First time on this instance?{" "}
          <Link href="/setup" className="mc-link">
            Create the admin account
          </Link>
        </p>
      }
    >
      <div data-testid="login-page">
        {notice && (
          <Alert tone="warning" className="mb-4">
            {notice}
          </Alert>
        )}
        {localDisabled && (
          <Alert tone="warning" className="mb-4">
            Local password login is reported as disabled for this instance. Sign in may not succeed.
          </Alert>
        )}
        {error && (
          <Alert tone="error" className="mb-4" data-testid="login-error">
            {error}
          </Alert>
        )}

        <form onSubmit={submit} className="space-y-4" data-testid="login-form" noValidate>
          <Field label="Email" htmlFor="login-email" required>
            <Input
              id="login-email"
              data-testid="login-email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoFocus
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              disabled={checking && !notice}
            />
          </Field>

          <Field label="Password" htmlFor="login-password" required>
            <div className="relative">
              <Input
                id="login-password"
                data-testid="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Your password"
                required
                className="pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-ink"
              >
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
              </button>
            </div>
          </Field>

          <Button
            type="submit"
            size="lg"
            loading={busy}
            disabled={checking && !notice}
            className="mt-2 w-full"
            data-testid="login-submit"
          >
            {!busy && <LogIn className="h-4 w-4" aria-hidden />}
            Sign in
          </Button>
        </form>

        <p className="mt-5 text-xs leading-relaxed text-faint">
          Trouble signing in? Confirm the API is running on the configured endpoint and that this browser can reach
          it.
        </p>
      </div>
    </AuthLayout>
  );
}
