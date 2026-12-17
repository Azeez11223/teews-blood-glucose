import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import AppMessage from "@/components/AppMessage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import api, { errorMessage } from "@/services/api";

const titles = { request: "Forgot password?", verify: "Check your email", complete: "Set a new password" };
const actions = { request: "Send code", verify: "Verify code", complete: "Reset password" };

export default function ForgotPassword({ initialEmail, onClose }) {
  const [step, setStep] = useState("request");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function startOver() {
    setResetToken("");
    setCode("");
    setStep("request");
    setMessage(null);
  }

  async function sendCode() {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      const address = email.trim().toLowerCase();
      await api.post("/auth/password-reset/request", { email: address });
      setEmail(address);
      setCode("");
      setStep("verify");
      setWait(60);
      if (step === "verify") setMessage({ type: "info", text: "Use the most recent code in your inbox." });
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setPending(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    if (step === "request") return sendCode();
    const { password, confirmPassword } = Object.fromEntries(new FormData(event.currentTarget));
    if (step === "complete" && password !== confirmPassword) {
      setMessage({ type: "error", text: "Passwords do not match." });
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      if (step === "verify") {
        const { data } = await api.post("/auth/password-reset/verify", { email, code });
        setCode("");
        setResetToken(data.resetToken);
        setStep("complete");
        setWait(0);
      } else {
        const { data } = await api.post("/auth/password-reset/complete", { resetToken, password, confirmPassword });
        onClose(email, data.message);
      }
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="bg-accent text-primary mb-5 grid size-12 place-items-center rounded-2xl">
        {step === "complete" ? <LockKeyhole /> : <Mail />}
      </div>
      <h1 className="text-3xl font-semibold tracking-tight">{titles[step]}</h1>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed wrap-anywhere">
        {step === "request" && "Enter the email you used to register as a patient or doctor. If you joined with Google, use Sign in with Google instead."}
        {step === "verify" && <>If your account is eligible, a six-digit code will arrive at <strong>{email}</strong>. It expires in 10 minutes.</>}
        {step === "complete" && "Email verified. Set your password within 5 minutes. This signs you out on all devices."}
      </p>
      <form key={step} onSubmit={submit} className="mt-6 grid gap-5">
        {step === "request" && (
          <div className="grid gap-2">
            <Label htmlFor="reset-email">Email address</Label>
            <Input id="reset-email" type="email" autoComplete="email" required maxLength={150} autoFocus
              placeholder="you@example.com" value={email} disabled={pending} className="h-12"
              onChange={event => setEmail(event.target.value)} />
          </div>
        )}
        {step === "verify" && (
          <div className="grid gap-2">
            <Label htmlFor="reset-code">Email confirmation code</Label>
            <Input id="reset-code" value={code} onChange={event => setCode(event.target.value)} required autoFocus
              inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
              placeholder="000000" className="h-14 text-center font-mono text-xl tracking-[0.4em] md:text-xl" />
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="link" className="p-0" disabled={pending} onClick={startOver}>Change email</Button>
              <Button type="button" variant="link" className="p-0" disabled={pending || wait > 0} onClick={sendCode}>
                {wait ? `Resend in ${wait}s` : "Resend code"}
              </Button>
            </div>
          </div>
        )}
        {step === "complete" && (
          <>
            <div className="grid gap-2">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" name="password" type="password" required autoFocus minLength={6}
                autoComplete="new-password" className="h-12" placeholder="At least 6 characters" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input id="confirm-password" name="confirmPassword" type="password" required minLength={6}
                autoComplete="new-password" className="h-12" />
            </div>
          </>
        )}
        <AppMessage message={message} />
        <Button type="submit" className="h-12 text-base" disabled={pending}>
          {pending && <LoaderCircle className="animate-spin" />}{actions[step]}
        </Button>
        {step === "complete" && message && (
          <Button type="button" variant="link" disabled={pending} onClick={startOver}>Request a new code</Button>
        )}
        <Button type="button" variant="ghost" disabled={pending} onClick={() => onClose(email)}>
          <ArrowLeft />Back to sign in
        </Button>
      </form>
    </>
  );
}
