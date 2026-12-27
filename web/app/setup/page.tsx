"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { ApiError } from "@/lib/api";
import { getAuthStatus, setupAccount } from "@/lib/auth";
import { errorMessage } from "@/lib/format";
import { Alert, Button, Field, Input } from "@/components/ui";
import { AuthLayout } from "@/components/AuthLayout";

export default function SetupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(true);
  const [alreadyInitialized, setAlreadyInitialized] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; confirm?: string }>({});

  const check = async () => {
    setChecking(true);
    setStatusError(null);
    try {
      const status = await getAuthStatus();
      setAlreadyInitialized(!status.setup_required);
    } catch (err) {
      setStatusError(errorMessage(err, "Could not check whether setup is required."));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    document.title = "Set up · FlightPlan Mission Control";
    void check();
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const errors: { email?: string; password?: string; confirm?: string } = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Enter a valid email address.";
    }
    if (password.length < 8) {
      errors.password = "Use at least 8 characters.";
    }
    if (confirmPassword !== password) {
      errors.confirm = "Passwords do not match.";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setBusy(true);
    setError(null);
    try {
      await setupAccount({
        email: trimmedEmail,
        password,
        name: name.trim() || undefined,
      });
      router.replace("/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setAlreadyInitialized(true);
        setError("This instance is already initialized. Sign in with the existing admin account.");
      } else {
        setError(errorMessage(err, "Could not create the admin account."));
      }
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Set up Mission Control"
      subtitle="Create the first administrator account for this instance. Everything stays on your machine."
      footer={
        <p>
          Already initialized?{" "}
          <Link href="/login" className="mc-link">
            Sign in
          </Link>
        </p>
      }
    >
      <div data-testid="setup-page">
        {alreadyInitialized ? (
          <div className="space-y-4">
            <Alert tone="info">
              This instance already has an administrator account. Setup is only available on a fresh installation.
            </Alert>
            {error && (
              <Alert tone="error" data-testid="setup-error">
                {error}
              </Alert>
            )}
            <Link href="/login" className="mc-link inline-flex items-center gap-1.5 text-sm">
              <ShieldCheck className="h-4 w-4" aria-hidden />
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            {statusError && (
              <Alert tone="warning" className="mb-4">
                {statusError} You can still try to create the account.
              </Alert>
            )}
            {error && (
              <Alert tone="error" className="mb-4" data-testid="setup-error">
                {error}
              </Alert>
            )}

            <form onSubmit={submit} className="space-y-4" data-testid="setup-form" noValidate>
              <Field label="Your name" htmlFor="setup-name" optional>
                <Input
                  id="setup-name"
                  data-testid="setup-name"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Ada Lovelace"
                  maxLength={120}
                  autoFocus
                />
              </Field>

              <Field label="Email" htmlFor="setup-email" required error={fieldErrors.email}>
                <Input
                  id="setup-email"
                  data-testid="setup-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="admin@example.com"
                  required
                  invalid={Boolean(fieldErrors.email)}
                />
              </Field>

              <Field
                label="Password"
                htmlFor="setup-password"
                required
                error={fieldErrors.password}
                hint="At least 8 characters. Stored locally; never shared with connectors."
              >
                <div className="relative">
                  <Input
                    id="setup-password"
                    data-testid="setup-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Choose a strong password"
                    minLength={8}
                    required
                    invalid={Boolean(fieldErrors.password)}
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

              <Field label="Confirm password" htmlFor="setup-confirm" required error={fieldErrors.confirm}>
                <Input
                  id="setup-confirm"
                  data-testid="setup-confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Repeat your password"
                  minLength={8}
                  required
                  invalid={Boolean(fieldErrors.confirm)}
                />
              </Field>

              <Button
                type="submit"
                size="lg"
                loading={busy}
                disabled={checking}
                className="mt-2 w-full"
                data-testid="setup-submit"
              >
                {!busy && <ShieldCheck className="h-4 w-4" aria-hidden />}
                Create admin account
              </Button>
            </form>

            <p className="mt-5 text-xs leading-relaxed text-faint">
              Setup can only run once. After the first admin exists, this endpoint returns 409 and you will sign in
              from the login page.
            </p>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
