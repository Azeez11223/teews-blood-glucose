import { useState } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, Stethoscope, User } from "lucide-react";
import Brand from "@/components/Brand";
import AppMessage from "@/components/AppMessage";
import ThemeToggle from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import api, { errorMessage } from "@/services/api";
import GoogleButton from "./GoogleButton";
import ForgotPassword from "./ForgotPassword";

export default function LoginRegister({ onLogin, expired }) {
  const [registering, setRegistering] = useState(false);
  const [role, setRole] = useState("patient");
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);
  const [challenge, setChallenge] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [google, setGoogle] = useState(null);
  const [resetEmail, setResetEmail] = useState(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [message, setMessage] = useState(expired
    ? { type: "info", text: "Your session expired. Please sign in again." }
    : null);

  async function authenticate(fields, form) {
    if (pending) return;
    setMessage(null);
    setPending(true);
    try {
      if (registering && !fields.credential) {
        await api.post("/auth/register", { ...fields, role });
        setRegistering(false);
        setVisible(false);
        form.elements.password.value = "";
        setMessage({ type: "success", text: role === "doctor"
          ? "Sign in to submit your professional profile for review."
          : "Account created. Sign in with your new password." });
      } else {
        const { data } = await api.post(fields.credential ? "/auth/google" : "/auth/login", fields);
        if (data.needsRegistration) {
          setGoogle({ credential: fields.credential, name: data.name, email: data.email });
          setRegistering(true);
          setVisible(false);
        } else if (data.requiresTwoFactor) {
          if (fields.credential) setGoogle({ credential: fields.credential });
          setRegistering(false);
          setVisible(false);
          setChallenge(true);
        } else {
          if (challenge && recovery) history.replaceState(null, "", "#security");
          onLogin(data);
        }
      }
    } catch (error) {
      setMessage({ type: "error", text: errorMessage(error) });
    } finally {
      setPending(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (google) {
      const step = challenge ? { code: fields.code } : { role, name: fields.name };
      return authenticate({ credential: google.credential, ...step });
    }
    return authenticate(fields, form);
  }

  function backToLogin() {
    setChallenge(false);
    setRecovery(false);
    setRegistering(false);
    setGoogle(null);
    setRole("patient");
    setMessage(null);
  }

  function closeReset(email, success) {
    setResetEmail(null);
    setLoginEmail(email);
    setVisible(false);
    setMessage(success ? { type: "success", text: success } : null);
  }

  return (
    <main className="bg-card relative grid min-h-svh p-3 sm:p-5 md:grid-cols-2">
      <aside className="hidden flex-col overflow-hidden rounded-3xl bg-[#d9f2ed] text-[#073e3b] md:flex dark:brightness-75">
        <div className="px-[9%] pt-[9%]">
          <Brand />
          <p className="mt-[clamp(3rem,10vh,9rem)] text-[clamp(2.5rem,4.6vw,5rem)] leading-[1.04] font-semibold tracking-[-0.055em]">
            Your glucose,<br />at a glance.
          </p>
          <p className="mt-5 max-w-sm text-base leading-relaxed text-[#295e57] lg:text-lg">
            Log daily readings and follow your blood glucose trends over time.
          </p>
        </div>
        <div className="relative -mt-1 min-h-52 flex-1">
          <img src="/valley.svg" alt="" className="absolute bottom-0 max-h-full w-full mask-t-from-85% object-cover object-[50%_72%]" />
        </div>
      </aside>
      <div className="absolute top-5 right-5 z-10 sm:top-9 sm:right-9"><ThemeToggle /></div>
      <section className="flex min-w-0 items-center justify-center px-4 py-16 sm:px-10">
        <div className="w-full min-w-0 max-w-[390px]">
          <div className="mb-12 md:hidden"><Brand /></div>
          {resetEmail !== null ? <ForgotPassword initialEmail={resetEmail} onClose={closeReset} /> : (
          <>
          <h1 className="text-[2.15rem] leading-tight font-semibold tracking-tight">
            {challenge ? "Verify your sign-in" : google ? "Finish your sign-up" : registering ? "Create your account" : "Welcome back"}
          </h1>
          <p className="text-muted-foreground mt-2 wrap-anywhere">
            {challenge ? (recovery ? "Enter one of your unused recovery codes." : "Open Google Authenticator and enter the 6-digit code shown under Sweety.")
              : google ? `Choose an account type for ${google.email}.`
                : registering ? "Choose your account type." : "Sign in to your Sweety account."}
          </p>
          {!challenge && !google && (
            <div className="mt-6 grid gap-4">
              <GoogleButton pending={pending} signup={registering} onCredential={credential => authenticate({ credential })} />
              <div className="text-muted-foreground flex items-center gap-3 text-xs">
                <span className="flex-1 border-t" />or use email<span className="flex-1 border-t" />
              </div>
            </div>
          )}
          <form className="mt-5 grid min-w-0 gap-5" onSubmit={submit}>
            {registering && (
              <Tabs value={role} onValueChange={setRole}>
                <TabsList aria-label="Account type" className="h-12 w-full">
                  <TabsTrigger value="patient" disabled={pending}><User />Patient</TabsTrigger>
                  <TabsTrigger value="doctor" disabled={pending}><Stethoscope />Doctor</TabsTrigger>
                </TabsList>
                <TabsContent value="patient" className="text-muted-foreground text-sm">
                  Log your readings and choose who can see your reports.
                </TabsContent>
                <TabsContent value="doctor" className="text-muted-foreground text-sm">
                  Submit your profile after sign-up. Approval and patient consent are required to view reports and give advice.
                </TabsContent>
              </Tabs>
            )}
            {registering && (
              <div className="grid gap-2.5">
                <Label htmlFor="name">Full name</Label>
                <div className="relative">
                  <User className="text-muted-foreground absolute top-3.5 left-3.5 size-4.5" />
                  <Input key={google?.email} defaultValue={google?.name} id="name" name="name" autoComplete="name" className="h-12 pl-10" placeholder="Your name" maxLength={100} required />
                </div>
              </div>
            )}
            {!google && <div className={challenge ? "hidden" : "grid gap-2.5"}>
              <Label htmlFor="email">Email address</Label>
              <div className="relative">
                <Mail className="text-muted-foreground absolute top-3.5 left-3.5 size-4.5" />
                <Input id="email" name="email" type="email" defaultValue={loginEmail} autoComplete="email" className="h-12 pl-10" placeholder="you@example.com" maxLength={150} required />
              </div>
            </div>}
            {!google && <div className={challenge ? "hidden" : "grid gap-2.5"}>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="password">Password</Label>
                {!registering && !challenge && (
                  <Button type="button" variant="link" className="h-auto p-0 text-sm" disabled={pending}
                    onClick={event => setResetEmail(event.currentTarget.form.elements.email.value)}>
                    Forgot password?
                  </Button>
                )}
              </div>
              <div className="relative">
                <LockKeyhole className="text-muted-foreground absolute top-3.5 left-3.5 size-4.5" />
                <Input
                  id="password" name="password" className="h-12 px-10" required
                  type={visible ? "text" : "password"}
                  minLength={registering ? 6 : undefined}
                  placeholder={registering ? "At least 6 characters" : "Enter your password"}
                  autoComplete={registering ? "new-password" : "current-password"}
                />
                <Button type="button" variant="ghost" size="icon" className="text-muted-foreground absolute top-1.5 right-1.5"
                  aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
                  {visible ? <EyeOff /> : <Eye />}
                </Button>
              </div>
            </div>}
            {challenge && (
              <div className="grid gap-2.5">
                <Label htmlFor="code">{recovery ? "Recovery code" : "Google Authenticator code"}</Label>
                <Input key={String(recovery)} id="code" name="code" autoComplete="one-time-code" required autoFocus
                  className="h-12 text-center font-mono tracking-wider" inputMode={recovery ? "text" : "numeric"}
                  maxLength={recovery ? 24 : 6} pattern={recovery ? undefined : "[0-9]{6}"}
                  placeholder={recovery ? "XXXX-XXXX-XXXX-XXXX-XXXX" : "000000"} />
              </div>
            )}
            <AppMessage message={message} />
            <Button type="submit" className="mt-1 h-12 text-base" disabled={pending}>
              {challenge ? "Verify and sign in" : registering ? "Create account" : "Sign in"}
              {pending ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
            </Button>
            {challenge ? (
              <div className="grid gap-1">
                <Button type="button" variant="link" disabled={pending}
                  onClick={() => { setRecovery(!recovery); setMessage(null); }}>
                  {recovery ? "Use Google Authenticator" : "Use a recovery code"}
                </Button>
                <Button type="button" variant="ghost" disabled={pending} onClick={backToLogin}>Back to sign in</Button>
              </div>
            ) : google ? (
              <Button type="button" variant="ghost" disabled={pending} onClick={backToLogin}>Back to sign in</Button>
            ) : <p className="text-muted-foreground text-center text-sm">
              {registering ? "Already have an account?" : "Don’t have an account?"}{" "}
              <Button type="button" variant="link" className="h-auto p-0 font-semibold" disabled={pending}
                onClick={() => {
                  setRegistering(!registering);
                  setRole("patient");
                  setMessage(null);
                  setVisible(false);
                }}>
                {registering ? "Sign in" : "Sign up"}
              </Button>
            </p>}
          </form>
          </>
          )}
        </div>
      </section>
    </main>
  );
}
