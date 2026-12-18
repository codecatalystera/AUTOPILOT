import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Palette,
  ShieldCheck,
} from "lucide-react";
import {
  mapServerUserToAdminUser,
  ServerUserPayload,
  useWorkspace,
} from "../context/WorkspaceContext";
import { ThemeToggle } from "../components/ThemeToggle";
import { supabase } from "../lib/supabase";

interface ProvidersMetadata {
  google: { configured: boolean; callbackUrl: string; requiredEnv: string[] };
  github: { configured: boolean; callbackUrl: string; requiredEnv: string[] };
  apple: { configured: boolean; callbackUrl: string; requiredEnv: string[] };
  emailDelivery: { configured: boolean; requiredEnv: string[] };
}

function GoogleBrandIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

function GitHubBrandIcon() {
  return (
    <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export function SignInPage() {
  const { signInWithToken, refreshAuthSession } = useWorkspace();

  const [mode, setMode] = useState<"signin" | "register" | "forgot" | "reset">("signin");
  const [providers, setProviders] = useState<ProvidersMetadata | null>(null);

  // Common email / password / registration state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [developerRole, setDeveloperRole] = useState("");
  const [resetToken, setResetToken] = useState("");

  // Email check for Admin verification gate
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [isAdminEmail, setIsAdminEmail] = useState(false);
  const [isPrimaryTeamEmail, setIsPrimaryTeamEmail] = useState(false);
  const [checkedEmailValue, setCheckedEmailValue] = useState<string | null>(null);

  // Team Admin Gate (Team Color -> Team Code -> TOTP)
  const [adminTab, setAdminTab] = useState<"team-code" | "totp">("team-code");
  const [memberName, setMemberName] = useState("");
  const [colorAnswer, setColorAnswer] = useState("");
  const [colorVerified, setColorVerified] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [teamCode, setTeamCode] = useState("");
  const [showTeamCode, setShowTeamCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");

  // OAuth popup state
  const [oauthConnecting, setOauthConnecting] = useState<string | null>(null);
  const [providerSetupHelp, setProviderSetupHelp] = useState<{
    title: string;
    requiredEnv: string[];
    callbackUrl: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [verificationPendingEmail, setVerificationPendingEmail] = useState<string | null>(null);

  const refreshAuthSessionRef = useRef(refreshAuthSession);
  refreshAuthSessionRef.current = refreshAuthSession;

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const trimmedEmail = email.trim().toLowerCase();
  const supabaseExchangeRef = useRef<Promise<void> | null>(null);

  const completeSupabaseSession = async (accessToken: string): Promise<void> => {
    if (!supabase) {
      setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
      return;
    }
    if (supabaseExchangeRef.current) return supabaseExchangeRef.current;

    const work = (async () => {
      const response = await fetch("/api/auth/supabase/exchange", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: "{}",
      });
      const data = await response.json().catch(() => ({})) as {
        token?: string;
        expiresAt?: string;
        user?: ServerUserPayload;
        isAdminSession?: boolean;
        error?: string;
      };
      if (!response.ok || !data.token || !data.user || data.isAdminSession) {
        throw new Error(data.error || "Unable to establish the AUTOPILOT QA application session.");
      }
      const mapped = mapServerUserToAdminUser(data.user, false);
      setSuccessMsg("Signed in securely. Loading your workspace...");
      signInWithToken(mapped, data.token, "ai-testing", data.expiresAt);
    })();

    supabaseExchangeRef.current = work;
    try {
      await work;
    } finally {
      if (supabaseExchangeRef.current === work) supabaseExchangeRef.current = null;
    }
  };


  useEffect(() => {
    fetch("/api/auth/providers")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setProviders(d);
      })
      .catch(() => {});

    // Support email-verification or password-reset deep links in hash
    const hashQuery = window.location.hash.split("?")[1];
    if (hashQuery) {
      const qs = new URLSearchParams(hashQuery);
      const token = qs.get("token");
      if (window.location.hash.includes("reset-password") && token) {
        setResetToken(token);
        setMode("reset");
      } else if (window.location.hash.includes("verify-email") && token) {
        void fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        })
          .then(async (r) => {
            const d = (await r.json()) as { verified?: boolean; error?: string };
            if (r.ok && d.verified) {
              setSuccessMsg("Email verified successfully. You can sign in below.");
            } else {
              setErrorMsg(d.error || "Email verification link is invalid or expired.");
            }
          })
          .catch(() => {});
      }
    }
  }, []);

  const stopPopupPoll = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setErrorMsg(null);
        setMode("reset");
        setSuccessMsg("Choose a new password for your AUTOPILOT QA account.");
        window.location.hash = "#/reset-password";
        return;
      }
      if (event === "SIGNED_IN" && session?.access_token) {
        queueMicrotask(() => {
          if (active && !window.location.hash.includes("reset-password")) {
            void completeSupabaseSession(session.access_token).catch((exchangeError) => {
              setErrorMsg(
                exchangeError instanceof Error
                  ? exchangeError.message
                  : "Unable to establish the workspace session."
              );
            });
          }
        });
      }
    });

    void supabase.auth.getSession().then(async ({ data, error }) => {
      if (!active || error || !data.session?.access_token) return;
      if (window.location.hash.includes("reset-password") || window.location.hash.includes("type=recovery")) {
        setMode("reset");
        return;
      }
      const restored = await refreshAuthSessionRef.current();
      if (active && !restored) {
        try {
          await completeSupabaseSession(data.session.access_token);
        } catch (exchangeError) {
          setErrorMsg(exchangeError instanceof Error ? exchangeError.message : "Unable to restore the workspace session.");
        }
      }
    }).catch(() => {});

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPopupPoll();
        popupRef.current = null;
        setOauthConnecting(null);
        setErrorMsg(null);
        setSuccessMsg("Authentication verified. Restoring your workspace...");
        await refreshAuthSession();
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        stopPopupPoll();
        popupRef.current = null;
        setOauthConnecting(null);
        setErrorMsg(event.data?.error || "OAuth authentication failed or was cancelled.");
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stopPopupPoll();
    };
  }, [refreshAuthSession]);

  // Live check whether typed email is an authorized admin email
  useEffect(() => {
    setColorVerified(false);
    setChallengeToken(null);
    setColorAnswer("");
    setTeamCode("");
    setTotpCode("");

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setIsAdminEmail(false);
      setIsPrimaryTeamEmail(false);
      setCheckedEmailValue(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      setCheckingEmail(true);
      try {
        const res = await fetch("/api/auth/check-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: trimmedEmail }),
        });
        const d = (await res.json()) as {
          valid?: boolean;
          email?: string;
          isAdminEmail?: boolean;
          isPrimaryTeamEmail?: boolean;
        };
        if (res.ok && d.valid) {
          setCheckedEmailValue(d.email || trimmedEmail);
          setIsAdminEmail(Boolean(d.isAdminEmail));
          setIsPrimaryTeamEmail(Boolean(d.isPrimaryTeamEmail));
        }
      } catch {
        setIsAdminEmail(false);
      } finally {
        setCheckingEmail(false);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [trimmedEmail]);

  const handleOAuthPopup = async (provider: "google" | "github" | "apple") => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setProviderSetupHelp(null);
    setOauthConnecting(provider);

    try {
      const res = await fetch(`/api/auth/oauth/${provider}/url`, { credentials: "include" });
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        code?: string;
        requiredEnv?: string[];
        callbackUrl?: string;
      };

      if (!res.ok || !data.url) {
        setOauthConnecting(null);
        setErrorMsg(data.error || `Unable to initiate ${provider} sign-in.`);
        if (data.requiredEnv && data.callbackUrl) {
          setProviderSetupHelp({
            title: `${provider.charAt(0).toUpperCase() + provider.slice(1)} OAuth Setup Required`,
            requiredEnv: data.requiredEnv,
            callbackUrl: data.callbackUrl,
          });
        }
        return;
      }

      const popup = window.open(data.url, "oauth_popup", "width=600,height=700");
      if (!popup) {
        setOauthConnecting(null);
        setErrorMsg("Popup was blocked by your browser. Allow popups to continue with OAuth.");
        return;
      }

      popupRef.current = popup;
      stopPopupPoll();
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPoll();
        popupRef.current = null;
        setOauthConnecting(null);
        const restored = await refreshAuthSession();
        if (!restored && !errorMsg) {
          setErrorMsg("Sign-in window closed before completing authentication.");
        }
      }, 500);
    } catch {
      setOauthConnecting(null);
      setErrorMsg("Failed to start OAuth sign-in. Check backend connectivity.");
    }
  };

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!trimmedEmail || !password) {
      setErrorMsg("Please enter your email and password.");
      return;
    }
    setSubmitting(true);
    try {
      // Preserve the existing high-assurance administrator gate.
      if (isAdminEmail) {
        const res = await fetch("/api/auth/login-password", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: trimmedEmail, password, totpCode }),
        });
        const data = await res.json() as {
          token?: string; expiresAt?: string; user?: ServerUserPayload;
          isAdminSession?: boolean; error?: string; code?: string;
        };
        if (!res.ok || !data.user || !data.token) {
          setErrorMsg(data.error || "Sign-in failed.");
          return;
        }
        const mapped = mapServerUserToAdminUser(data.user, Boolean(data.isAdminSession));
        setSuccessMsg("Administrator verification successful. Loading your workspace...");
        signInWithToken(mapped, data.token, "admin-overview", data.expiresAt);
        return;
      }

      if (!supabase) {
        setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
        return;
      }
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });
      if (error) {
        setErrorMsg(error.message || "Invalid email or password.");
        return;
      }
      if (!data.session?.access_token) {
        setErrorMsg("Sign-in did not return an active session. Verify your email and try again.");
        return;
      }
      await completeSupabaseSession(data.session.access_token);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Authentication service is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg("Enter a valid email address.");
      return;
    }
    if (isAdminEmail) {
      setErrorMsg("Administrator accounts are provisioned separately. Use the administrator sign-in flow.");
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setErrorMsg("Password must be at least 8 characters and include a letter and a number.");
      return;
    }
    if (!supabase) {
      setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
      return;
    }
    setSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          // These are display/profile fields only. Server authorization assigns
          // developer role independently.
          data: {
            full_name: fullName.trim().slice(0, 80),
            team_name: teamName.trim().slice(0, 80),
            developer_role: developerRole.trim().slice(0, 80),
          },
        },
      });
      if (error) {
        setErrorMsg(error.message || "Registration failed.");
        return;
      }
      setVerificationPendingEmail(trimmedEmail);
      setPassword("");
      if (data.session?.access_token) {
        await completeSupabaseSession(data.session.access_token);
        return;
      }
      setMode("signin");
      setSuccessMsg("Account created. Check your inbox and verify your email before signing in.");
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Registration service is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    const targetEmail = verificationPendingEmail || trimmedEmail;
    if (!targetEmail) {
      setErrorMsg("Enter the email address used to create your account.");
      return;
    }
    if (!supabase) {
      setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: targetEmail,
        options: { emailRedirectTo: `${window.location.origin}/` },
      });
      if (error) {
        setErrorMsg(error.message || "Could not resend the verification email.");
        return;
      }
      setSuccessMsg("If this address has a pending registration, a verification email has been sent.");
    } catch {
      setErrorMsg("Authentication service is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!trimmedEmail) {
      setErrorMsg("Enter your registered email address.");
      return;
    }
    if (!supabase) {
      setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: `${window.location.origin}/`,
      });
      if (error) {
        setErrorMsg(error.message || "Unable to send password reset email.");
        return;
      }
      setSuccessMsg("If an account exists for this address, password reset instructions have been sent.");
    } catch {
      setErrorMsg("Authentication service is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setErrorMsg("Password must be at least 8 characters and include a letter and a number.");
      return;
    }
    if (!supabase) {
      setErrorMsg("Supabase Auth is not configured. Contact the project administrator.");
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setErrorMsg(error.message || "Unable to update password.");
        return;
      }
      await supabase.auth.signOut();
      setSuccessMsg("Password updated. Sign in with your new password.");
      setMode("signin");
      setPassword("");
      setResetToken("");
    } catch {
      setErrorMsg("Authentication service is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyColorQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colorAnswer.trim()) {
      setErrorMsg("Answer the team color security question first.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/auth/verify-team-color", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: checkedEmailValue, colorAnswer }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        challengeToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.challengeToken) {
        setErrorMsg(data.error || "Incorrect team color answer.");
        return;
      }
      setChallengeToken(data.challengeToken);
      setColorVerified(true);
      setSuccessMsg("Security check passed. Enter the Team Code below.");
    } catch {
      setErrorMsg("Authentication server is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTeamCodeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeToken || !teamCode.trim()) {
      setErrorMsg("Enter the Team Code to sign in.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/login-team-code", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: checkedEmailValue,
          challengeToken,
          teamCode,
          memberName: memberName.trim(),
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        expiresAt?: string;
        user?: ServerUserPayload;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setErrorMsg(data.error || "Team Code verification failed.");
        return;
      }
      const mapped = mapServerUserToAdminUser(data.user, true);
      setSuccessMsg("Verified Team Admin access granted. Opening Admin Dashboard...");
      window.setTimeout(
        () => signInWithToken(mapped, data.token || null, "admin-overview", data.expiresAt),
        200
      );
    } catch {
      setErrorMsg("Authentication server is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTotpLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = totpCode.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      setErrorMsg("Enter a valid 6-digit Google Authenticator code.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/login-totp", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: checkedEmailValue,
          totpCode: cleanCode,
          memberName: memberName.trim(),
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        expiresAt?: string;
        user?: ServerUserPayload;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setErrorMsg(data.error || "Google Authenticator verification failed.");
        return;
      }
      const mapped = mapServerUserToAdminUser(data.user, true);
      setSuccessMsg("Google Authenticator verified. Opening Admin Dashboard...");
      window.setTimeout(
        () => signInWithToken(mapped, data.token || null, "admin-overview", data.expiresAt),
        200
      );
    } catch {
      setErrorMsg("Authentication server is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-center px-gutter-md py-gutter-xl bg-surface">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md flex flex-col gap-gutter-lg">
        {/* Brand Header */}
        <header className="flex flex-col items-center text-center gap-gutter-sm">
          <div className="w-11 h-11 rounded bg-primary-container border border-primary flex items-center justify-center">
            <Cpu className="w-5 h-5 text-secondary" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <h1 className="font-headline text-headline-md text-on-surface tracking-tight">
              AUTOPILOT QA
            </h1>
            <p className="font-body text-body-sm text-text-secondary">
              Developer Authentication &amp; Hindsight Workspace · CODE CATALYST
            </p>
          </div>
        </header>

        {/* Auth Card */}
        <section
          className="bg-surface-card border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
          aria-label="Workspace Authentication"
        >
          {/* Mode Tabs */}
          {(mode === "signin" || mode === "register") && (
            <div
              className="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-surface-secondary border border-outline"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`px-gutter-sm py-gutter-xs rounded transition-colors ${
                  mode === "signin"
                    ? "bg-surface-elevated text-on-surface border border-outline"
                    : "text-text-secondary hover:text-on-surface"
                }`}
              >
                <span className="font-label text-label-md">Sign In</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "register"}
                onClick={() => {
                  setMode("register");
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`px-gutter-sm py-gutter-xs rounded transition-colors ${
                  mode === "register"
                    ? "bg-surface-elevated text-on-surface border border-outline"
                    : "text-text-secondary hover:text-on-surface"
                }`}
              >
                <span className="font-label text-label-md">Create Account</span>
              </button>
            </div>
          )}

          {/* Alerts */}
          {errorMsg && (
            <div
              role="alert"
              className="p-gutter-sm rounded bg-surface-secondary border border-error flex items-start gap-gutter-sm"
            >
              <AlertCircle className="w-4 h-4 text-error shrink-0 mt-0.5" aria-hidden="true" />
              <span className="font-body text-body-sm text-on-surface">{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              aria-live="polite"
              className="p-gutter-sm rounded bg-surface-secondary border border-success flex items-start gap-gutter-sm"
            >
              <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" aria-hidden="true" />
              <span className="font-body text-body-sm text-on-surface">{successMsg}</span>
            </div>
          )}
          {verificationPendingEmail && (
            <button
              type="button"
              onClick={() => void handleResendVerification()}
              disabled={submitting}
              className="self-start px-gutter-md py-gutter-xs rounded border border-outline text-secondary hover:opacity-90 disabled:opacity-60 font-label text-label-md"
            >
              Resend verification email to {verificationPendingEmail}
            </button>
          )}

          {providerSetupHelp && (
            <div className="p-gutter-sm rounded bg-surface-secondary border border-warning/60 flex flex-col gap-1">
              <span className="font-label text-label-md text-warning">
                {providerSetupHelp.title}
              </span>
              <span className="font-body text-body-sm text-text-secondary">
                Set {providerSetupHelp.requiredEnv.join(", ")} in AI Studio Settings &gt; Secrets and
                register callback URI:
              </span>
              <code className="font-mono text-mono-sm text-secondary break-all">
                {providerSetupHelp.callbackUrl}
              </code>
            </div>
          )}

          {/* Social OAuth Login (Google, GitHub, Optional Apple) */}
          {(mode === "signin" || mode === "register") && !isPrimaryTeamEmail && (
            <div className="flex flex-col gap-gutter-sm">
              <button
                type="button"
                disabled={Boolean(oauthConnecting) || submitting}
                onClick={() => void handleOAuthPopup("google")}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-white text-[#0F172A] border border-outline hover:opacity-95 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:opacity-60"
              >
                {oauthConnecting === "google" ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <GoogleBrandIcon />
                )}
                <span className="font-label text-label-lg">Continue with Google</span>
              </button>

              <button
                type="button"
                disabled={Boolean(oauthConnecting) || submitting}
                onClick={() => void handleOAuthPopup("github")}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-[#1F2937] text-white border border-outline hover:bg-[#2B3748] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:opacity-60"
              >
                {oauthConnecting === "github" ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <GitHubBrandIcon />
                )}
                <span className="font-label text-label-lg">Continue with GitHub</span>
              </button>

              {providers?.apple.configured && (
                <button
                  type="button"
                  disabled={Boolean(oauthConnecting) || submitting}
                  onClick={() => void handleOAuthPopup("apple")}
                  className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-black text-white border border-outline hover:opacity-90 transition-opacity"
                >
                  <span className="font-label text-label-lg">Sign in with Apple</span>
                </button>
              )}

              <div className="flex items-center gap-gutter-sm pt-1">
                <div className="flex-1 h-px bg-outline" />
                <span className="font-label text-label-sm text-text-secondary">
                  OR WITH EMAIL
                </span>
                <div className="flex-1 h-px bg-outline" />
              </div>
            </div>
          )}

          {/* Mode: Forgot Password */}
          {mode === "forgot" && (
            <form onSubmit={handleForgotPassword} className="flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md text-on-surface">Reset Password</h2>
                <button
                  type="button"
                  onClick={() => {
                    setMode("signin");
                    setErrorMsg(null);
                  }}
                  className="font-label text-label-sm text-secondary hover:underline"
                >
                  Back to Sign In
                </button>
              </div>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Account Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="developer@company.com"
                  className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
                />
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span className="font-label text-label-lg">Send Reset Link</span>
              </button>
            </form>
          )}

          {/* Mode: Complete Password Reset */}
          {mode === "reset" && (
            <form onSubmit={handleResetPassword} className="flex flex-col gap-gutter-md">
              <h2 className="font-title text-title-md text-on-surface">Set New Password</h2>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">New Password</span>
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="Min 8 chars, letters + numbers"
                  className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                />
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full px-gutter-md py-gutter-sm rounded bg-primary text-on-primary"
              >
                <span className="font-label text-label-lg">Update Password</span>
              </button>
            </form>
          )}

          {/* Email Field (for Sign In / Register) */}
          {(mode === "signin" || mode === "register") && (
            <div className="flex flex-col gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <label htmlFor="auth-email" className="font-label text-label-md text-on-surface">
                    Email Address
                  </label>
                  <span
                    className={`font-label text-label-sm ${
                      checkingEmail
                        ? "text-text-secondary"
                        : isAdminEmail
                        ? "text-success"
                        : "text-text-secondary"
                    }`}
                  >
                    {checkingEmail
                      ? "Checking..."
                      : isAdminEmail
                      ? "Verified Admin Account"
                      : "Developer Account"}
                  </span>
                </div>
                <div className="relative flex items-center">
                  <Mail
                    className="w-4 h-4 text-text-secondary absolute left-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    required
                    className="w-full pl-9 pr-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface placeholder-text-muted focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              </div>

              {/* PRIMARY ADMIN FLOW (codecatalystera@gmail.com: Team Color Gate -> Team Code -> Google Authenticator) */}
              {mode === "signin" && isPrimaryTeamEmail ? (
                <div className="flex flex-col gap-gutter-md pt-gutter-xs border-t border-outline">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">
                      Team Member Name (optional)
                    </span>
                    <input
                      type="text"
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="e.g. Dhanraj, Bunny, Prasad"
                      className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                    />
                  </label>

                  <div
                    className="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-surface-secondary border border-outline"
                    role="tablist"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminTab === "team-code"}
                      onClick={() => {
                        setAdminTab("team-code");
                        setErrorMsg(null);
                      }}
                      className={`px-gutter-sm py-gutter-xs rounded transition-colors ${
                        adminTab === "team-code"
                          ? "bg-surface-elevated text-on-surface border border-outline"
                          : "text-text-secondary hover:text-on-surface"
                      }`}
                    >
                      <span className="font-label text-label-md">Team Code</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminTab === "totp"}
                      onClick={() => {
                        setAdminTab("totp");
                        setErrorMsg(null);
                      }}
                      className={`px-gutter-sm py-gutter-xs rounded transition-colors ${
                        adminTab === "totp"
                          ? "bg-surface-elevated text-on-surface border border-outline"
                          : "text-text-secondary hover:text-on-surface"
                      }`}
                    >
                      <span className="font-label text-label-md">Google Authenticator</span>
                    </button>
                  </div>

                  {adminTab === "team-code" ? (
                    !colorVerified ? (
                      <form
                        onSubmit={handleVerifyColorQuestion}
                        className="flex flex-col gap-gutter-sm p-gutter-md rounded bg-surface-secondary border border-outline"
                      >
                        <div className="flex items-center gap-gutter-xs">
                          <Palette className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
                          <span className="font-label text-label-md text-on-surface">
                            Security Question
                          </span>
                        </div>
                        <p className="font-body text-body-sm text-text-secondary">
                          Which color represents your team?
                        </p>
                        <input
                          id="team-color-answer"
                          type="text"
                          value={colorAnswer}
                          onChange={(e) => setColorAnswer(e.target.value)}
                          placeholder="Enter team color..."
                          autoComplete="off"
                          required
                          className="w-full px-gutter-md py-gutter-sm rounded bg-surface border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90"
                        >
                          <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span className="font-label text-label-lg">
                            {submitting ? "Verifying..." : "Verify Answer & Unlock Team Code"}
                          </span>
                        </button>
                      </form>
                    ) : (
                      <form
                        onSubmit={handleTeamCodeLogin}
                        className="flex flex-col gap-gutter-sm p-gutter-md rounded bg-surface-secondary border border-primary/60"
                      >
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <label
                            htmlFor="team-code-input"
                            className="font-label text-label-md text-on-surface"
                          >
                            Team Code
                          </label>
                          <span className="font-label text-label-sm text-success">
                            Security check passed
                          </span>
                        </div>
                        <div className="relative flex items-center">
                          <input
                            id="team-code-input"
                            type={showTeamCode ? "text" : "password"}
                            value={teamCode}
                            onChange={(e) => setTeamCode(e.target.value)}
                            placeholder="Enter Team Code"
                            autoComplete="off"
                            required
                            className="w-full pl-gutter-md pr-10 py-gutter-sm rounded bg-surface border border-outline font-mono text-body-md text-on-surface focus:outline-none focus:border-primary"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTeamCode((s) => !s)}
                            aria-label={showTeamCode ? "Hide Team Code" : "Show Team Code"}
                            className="absolute right-2 p-1 text-text-secondary hover:text-on-surface"
                          >
                            {showTeamCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90"
                        >
                          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span className="font-label text-label-lg">
                            {submitting ? "Signing In..." : "Unlock Admin Dashboard"}
                          </span>
                        </button>
                      </form>
                    )
                  ) : (
                    <form
                      onSubmit={handleTotpLogin}
                      className="flex flex-col gap-gutter-sm p-gutter-md rounded bg-surface-secondary border border-outline"
                    >
                      <label
                        htmlFor="totp-code-input"
                        className="font-label text-label-md text-on-surface"
                      >
                        6-Digit Google Authenticator Code
                      </label>
                      <input
                        id="totp-code-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="000000"
                        className="w-full px-gutter-md py-gutter-sm rounded bg-surface border border-outline font-mono text-title-lg text-on-surface tracking-widest text-center"
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90"
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="font-label text-label-lg">
                          {submitting ? "Verifying..." : "Verify & Open Admin Dashboard"}
                        </span>
                      </button>
                    </form>
                  )}
                </div>
              ) : mode === "signin" ? (
                /* Standard Email & Password Sign-In (also supports Secondary Admin with optional 2FA) */
                <form onSubmit={handleEmailPasswordLogin} className="flex flex-col gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <label
                        htmlFor="auth-password"
                        className="font-label text-label-md text-on-surface"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode("forgot");
                          setErrorMsg(null);
                        }}
                        className="font-label text-label-sm text-secondary hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative flex items-center">
                      <input
                        id="auth-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        required
                        className="w-full pl-gutter-md pr-10 py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-2 p-1 text-text-secondary hover:text-on-surface"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {isAdminEmail && (
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">
                        6-Digit Authenticator Code (if 2FA configured)
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="000000"
                        className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline font-mono text-body-md text-on-surface tracking-widest"
                      />
                    </label>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                    <span className="font-label text-label-lg">
                      {submitting ? "Signing In..." : "Sign In with Email"}
                    </span>
                  </button>
                </form>
              ) : (
                /* Create Account (Registration) */
                <form onSubmit={handleRegister} className="flex flex-col gap-gutter-md">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">Full Name</span>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ada Lovelace"
                      required
                      className="w-full px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">
                        Team Name (opt.)
                      </span>
                      <input
                        type="text"
                        value={teamName}
                        onChange={(e) => setTeamName(e.target.value)}
                        placeholder="Code Catalyst"
                        className="w-full px-gutter-sm py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
                      />
                    </label>
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Role (opt.)</span>
                      <input
                        type="text"
                        value={developerRole}
                        onChange={(e) => setDeveloperRole(e.target.value)}
                        placeholder="Full-Stack Engineer"
                        className="w-full px-gutter-sm py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">Password</span>
                    <div className="relative flex items-center">
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 8 chars with letter & number"
                        required
                        className="w-full pl-gutter-md pr-10 py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-2 p-1 text-text-secondary hover:text-on-surface"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </label>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                    <span className="font-label text-label-lg">
                      {submitting ? "Creating Account..." : "Create Developer Account"}
                    </span>
                  </button>
                </form>
              )}
            </div>
          )}
        </section>

        <footer className="flex items-center justify-between px-gutter-xs text-text-secondary">
          <span className="font-mono text-mono-sm">AUTOPILOT QA · OAuth + Hindsight</span>
          <span className="font-mono text-mono-sm">PKCE · SameSite=None · SQLite</span>
        </footer>
      </div>
    </main>
  );
}
