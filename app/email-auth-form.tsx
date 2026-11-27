"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSignIn, useSignUp, useUser } from "@clerk/nextjs";
import { ArrowRight, Eye, EyeOff, LoaderCircle, Mail } from "lucide-react";

type Stage = "credentials" | "verify-signup" | "verify-login" | "reset-email" | "reset-code" | "reset-password";
type AuthError = { message?: string; longMessage?: string };

function message(error: unknown) {
  const value = error as AuthError | null;
  return value?.longMessage || value?.message || "We couldn’t complete that request. Please try again.";
}

export function EmailAuthForm({ mode, target, ownerEmail }: { mode: "login" | "signup"; target: string; ownerEmail: string }) {
  const { signIn, fetchStatus: signInStatus } = useSignIn();
  const { signUp, fetchStatus: signUpStatus } = useSignUp();
  const { isLoaded } = useUser();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { setHydrated(true); }, []);
  const [stage, setStage] = useState<Stage>("credentials");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [factor, setFactor] = useState<"email_code" | "totp" | "backup_code">("email_code");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const signup = mode === "signup";
  const busy = submitting || signInStatus === "fetching" || signUpStatus === "fetching";
  // Clerk resources exist during SSR. Enable submission only after React has
  // attached the handler and Clerk has initialized in this browser.
  const ready = hydrated && isLoaded && Boolean(signIn && signUp);

  const navigate = ({ decorateUrl }: { decorateUrl: (url: string) => string }) => window.location.assign(decorateUrl(target));

  async function finishSignIn() {
    if (signIn.status === "complete") {
      const result = await signIn.finalize({ navigate });
      if (result.error) throw result.error;
      return;
    }
    if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
      const factors = signIn.supportedSecondFactors || [];
      if (factors.some(item => item.strategy === "email_code")) {
        const result = await signIn.mfa.sendEmailCode();
        if (result.error) throw result.error;
        setFactor("email_code");
        setResendAt(Date.now() + 30000);
      } else if (factors.some(item => item.strategy === "totp")) setFactor("totp");
      else if (factors.some(item => item.strategy === "backup_code")) setFactor("backup_code");
      else throw new Error("Your account requires a security method that isn’t available here. Contact your workspace owner.");
      setCode("");
      setStage("verify-login");
      return;
    }
    if (signIn.status === "needs_new_password") { setPassword(""); setConfirmation(""); setStage("reset-password"); return; }
    throw new Error("Sign-in needs another step. Please restart and try again.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    setSubmitting(true); setError(""); setNotice("");
    try {
      if(email.trim().toLowerCase()!==ownerEmail)throw new Error("Use the workspace owner’s email address.");
      if (stage === "credentials" && signup) {
        if (password !== confirmation) throw new Error("The passwords don’t match.");
        const draft = { name: name.trim(), email: email.trim().toLowerCase() };
        if (!draft.name) throw new Error("Enter your full name.");
        const result = await signUp.password({ emailAddress: draft.email, password, unsafeMetadata: { fullName: draft.name } });
        if (result.error) throw result.error;
        if (signUp.status === "complete") {
          const completed = await signUp.finalize({ navigate });
          if (completed.error) throw completed.error;
        } else {
          const verification = await signUp.verifications.sendEmailCode();
          if (verification.error) throw verification.error;
          setPassword(""); setConfirmation(""); setStage("verify-signup"); setResendAt(Date.now() + 30000);
        }
      } else if (stage === "credentials") {
        const result = await signIn.password({ emailAddress: email.trim(), password });
        if (result.error) throw result.error;
        await finishSignIn();
      } else if (stage === "verify-signup") {
        const result = await signUp.verifications.verifyEmailCode({ code });
        if (result.error) throw result.error;
        if (signUp.status !== "complete") throw new Error("Your account still needs information. Go back and complete every field.");
        const completed = await signUp.finalize({ navigate });
        if (completed.error) throw completed.error;
      } else if (stage === "verify-login") {
        const result = factor === "totp" ? await signIn.mfa.verifyTOTP({ code }) : factor === "backup_code" ? await signIn.mfa.verifyBackupCode({ code }) : await signIn.mfa.verifyEmailCode({ code });
        if (result.error) throw result.error;
        await finishSignIn();
      } else if (stage === "reset-email") {
        const started = await signIn.create({ identifier: email.trim() });
        if (started.error) throw started.error;
        const result = await signIn.resetPasswordEmailCode.sendCode();
        if (result.error) throw result.error;
        setCode(""); setStage("reset-code"); setResendAt(Date.now() + 30000);
      } else if (stage === "reset-code") {
        const result = await signIn.resetPasswordEmailCode.verifyCode({ code });
        if (result.error) throw result.error;
        setPassword(""); setConfirmation(""); setStage("reset-password");
      } else if (stage === "reset-password") {
        if (password !== confirmation) throw new Error("The passwords don’t match.");
        const result = await signIn.resetPasswordEmailCode.submitPassword({ password });
        if (result.error) throw result.error;
        await finishSignIn();
      }
    } catch (failure) { setError(message(failure)); }
    finally { setSubmitting(false); }
  }

  async function resend() {
    if (busy) return;
    if (Date.now() < resendAt) { setNotice("Please wait 30 seconds before requesting another code."); return; }
    setSubmitting(true); setError(""); setNotice("");
    try {
      const result = stage === "verify-signup" ? await signUp.verifications.sendEmailCode() : stage === "reset-code" ? await signIn.resetPasswordEmailCode.sendCode() : await signIn.mfa.sendEmailCode();
      if (result.error) throw result.error;
      setResendAt(Date.now() + 30000); setNotice("A new code is on its way. Check your inbox and spam folder.");
    } catch (failure) { setError(message(failure)); }
    finally { setSubmitting(false); }
  }

  async function restart() {
    setError(""); setNotice(""); setCode(""); setPassword(""); setConfirmation("");
    if (!signup) await signIn.reset();
    setStage("credentials");
  }

  const verification = stage === "verify-signup" || stage === "verify-login" || stage === "reset-code";
  return <form className="email-auth-form" method="post" onSubmit={submit}>
    {verification ? <>
      <div className="email-auth-step"><span><Mail size={22} /></span><h3>{stage === "reset-code" ? "Reset your password" : "Verify your account"}</h3><p>{stage === "verify-login" && factor === "totp" ? "Enter the code from your authenticator app." : stage === "verify-login" && factor === "backup_code" ? "Enter one of your saved backup codes." : <>Enter the verification code sent to <strong>{email || signUp.emailAddress}</strong>.</>}</p></div>
      <label htmlFor="auth-code">{factor === "backup_code" && stage === "verify-login" ? "Backup code" : "Verification code"}<input id="auth-code" name="code" type="text" autoComplete="one-time-code" inputMode={factor === "backup_code" ? "text" : "numeric"} required minLength={factor === "backup_code" ? 1 : 6} maxLength={factor === "backup_code" ? 30 : 8} value={code} onChange={event => setCode(event.target.value.trim())} autoFocus placeholder="Enter your code" /></label>
    </> : <>
      {stage === "reset-email" && <div className="email-auth-step"><h3>Forgot your password?</h3><p>Enter your account email. We’ll send a code so you can choose a new password.</p></div>}
      {stage === "reset-password" && <div className="email-auth-step"><h3>Choose a new password</h3><p>Use a strong password you haven’t used before.</p></div>}
      {signup && stage === "credentials" && <><label htmlFor="auth-name">Full name<input id="auth-name" name="name" autoComplete="name" required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="Alex Morgan" /></label></>}
      {stage !== "reset-password" && <label htmlFor="auth-email">Email address<input id="auth-email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="you@company.com" /></label>}
      {stage !== "reset-email" && <label htmlFor="auth-password">{stage === "reset-password" ? "New password" : "Password"}<span className="email-auth-password"><input id="auth-password" name="password" type={showPassword ? "text" : "password"} autoComplete={signup || stage === "reset-password" ? "new-password" : "current-password"} required minLength={signup || stage === "reset-password" ? 8 : 1} maxLength={256} value={password} onChange={event => setPassword(event.target.value)} placeholder={signup || stage === "reset-password" ? "At least 8 characters" : "Enter your password"} /><button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>}
      {(signup && stage === "credentials" || stage === "reset-password") && <label htmlFor="auth-confirm-password">Confirm password<input id="auth-confirm-password" name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={8} maxLength={256} value={confirmation} onChange={event => setConfirmation(event.target.value)} placeholder="Enter your password again" /></label>}
      {!signup && stage === "credentials" && <button className="email-auth-link email-auth-forgot" type="button" disabled={busy} onClick={() => { setError(""); setStage("reset-email"); }}>Forgot password?</button>}
    </>}
    {error && <p className="email-auth-error" role="alert">{error}</p>}
    {notice && <p className="email-auth-notice" role="status">{notice}</p>}
    <div id="clerk-captcha" />
    <button className="m-button m-primary email-auth-submit" type="submit" disabled={busy || !ready}>{busy ? <><LoaderCircle className="email-auth-spinner" size={18} />Please wait…</> : !ready ? "Loading secure sign-in…" : verification ? <>Verify and continue<ArrowRight size={18} /></> : stage === "reset-email" ? "Send reset code" : stage === "reset-password" ? "Save password and sign in" : signup ? <>Create account<ArrowRight size={18} /></> : <>Log in<ArrowRight size={18} /></>}</button>
    {verification && (stage !== "verify-login" || factor === "email_code") && <button type="button" className="email-auth-link" onClick={() => void resend()} disabled={busy}>Send a new code</button>}
    {stage !== "credentials" && <button type="button" className="email-auth-link" onClick={() => void restart()} disabled={busy}>Back to {signup ? "sign up" : "log in"}</button>}
  </form>;
}
