import { useState } from "react";
import { Download, ShieldCheck, Smartphone } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import useResource from "@/hooks/useResource";
import { getStoredToken } from "@/lib/session";
import api, { errorMessage } from "@/services/api";
import GoogleButton from "./GoogleButton";

const actions = {
  setup: "Continue to setup",
  enable: "Verify and enable 2FA",
  regenerate: "Replace recovery codes",
  disable: "Disable 2FA",
};

function RecoveryCodes({ codes, done }) {
  function download() {
    const file = new Blob(["Sweety recovery codes — each code works once.\n\n", codes.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sweety-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="space-y-4">
      <h3 className="flex items-center gap-2 font-semibold"><ShieldCheck className="text-primary size-5" />2FA is enabled</h3>
      <p className="text-muted-foreground text-sm">
        Save these one-time recovery codes somewhere private, separate from your phone.
        If you lose access to Google Authenticator, use one to sign in. They won’t be shown again.
      </p>
      <ul className="bg-muted grid gap-2 rounded-xl p-4 text-center font-mono text-sm select-all sm:grid-cols-2">
        {codes.map(code => <li key={code}>{code}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={download}><Download />Download codes</Button>
        <Button onClick={done}>I’ve saved my codes</Button>
      </div>
    </div>
  );
}

function GoogleAuthenticator({ status, start }) {
  return (
    <div className="divide-y rounded-xl border">
      <div className="flex flex-wrap items-center gap-4 p-4">
        <Smartphone className="text-primary size-5" />
        <div className="min-w-40 flex-1">
          <h3 className="font-semibold">Google Authenticator</h3>
          <p className="text-muted-foreground text-sm">
            Enter the 6-digit code shown under Sweety in Google Authenticator. It changes every 30 seconds.
          </p>
        </div>
        {status.enabled ? (
          <Button variant="outline" onClick={() => start("disable")}>Disable 2FA</Button>
        ) : <Button onClick={() => start("setup")}>Enable 2FA</Button>}
      </div>
      {status.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <p className="text-muted-foreground text-sm">Account recovery · {status.remaining} unused codes</p>
          <Button variant="outline" size="sm" onClick={() => start("regenerate")}>Get new codes</Button>
        </div>
      )}
    </div>
  );
}

export default function Security() {
  const { data, error, retry } = useResource("/security/2fa", 0, 30000);
  const [action, setAction] = useState("");
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [credential, setCredential] = useState("");

  function reset() {
    setAction("");
    setFailure("");
    setSetup(null);
    setCodes(null);
    setCredential("");
    retry();
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const token = getStoredToken();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (data.google && !setup) {
      if (!credential) return;
      body.credential = credential;
    }
    setFailure("");
    setPending(true);
    try {
      const response = await api.post(`/security/2fa/${action}`, body);
      if (getStoredToken() !== token) return;
      if (action === "setup") {
        setSetup(response.data);
        setAction("enable");
      } else {
        localStorage.setItem("token", response.data.token);
        setSetup(null);
        if (response.data.recoveryCodes) setCodes(response.data.recoveryCodes);
        else reset();
      }
    } catch (err) {
      if (err.response?.status === 403) setCredential("");
      setFailure(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!data) return <LoadState error={error} retry={retry} />;
  const enabled = data.enabled || Boolean(codes);
  const recentReset = action === "disable" && data.recentRecovery;
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3 text-xl">
          Two-factor authentication
          <Badge variant={enabled ? "default" : "secondary"}>{enabled ? "Enabled" : "Off"}</Badge>
        </CardTitle>
        <CardDescription>Require a verification code after {data.google ? "Google sign-in" : "your password"}.</CardDescription>
      </CardHeader>
      <CardContent>
        {data.recentRecovery && !action && (
          <p role="status" className="bg-accent mb-4 rounded-lg p-3 text-sm">
            You signed in with a recovery code. Lost your phone? Within 5 minutes of signing in,
            disable 2FA by confirming your identity, then enable it again on your new device.
          </p>
        )}
        {codes ? <RecoveryCodes codes={codes} done={reset} /> : !action ? (
          <GoogleAuthenticator status={data} start={setAction} />
        ) : (
          <form key={action} className="grid max-w-lg gap-4" onSubmit={submit}>
            {action === "setup" && <p className="text-sm">Confirm your identity to set up Google Authenticator.</p>}
            {action === "regenerate" && <p className="text-sm">Your old recovery codes will stop working.</p>}
            {action === "disable" && (
              <p className="text-sm">Your app and recovery codes will stop working. You’ll sign in with {data.google ? "Google" : "your password"} alone.</p>
            )}
            {setup ? (
              <>
                <p className="text-sm">In Google Authenticator, tap <strong>+ → Scan a QR code</strong>.
                  {" "}Scan the code below, then enter the 6-digit Sweety code within 10 minutes.</p>
                <img src={setup.qr} width="224" height="224" className="rounded-lg border" alt="Google Authenticator setup QR code" />
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Can’t scan? Show setup key</summary>
                  <p className="mt-2">Tap <strong>+ → Enter a setup key</strong>. Name the account Sweety, enter this key and choose <strong>Time based</strong>.</p>
                  <code className="bg-muted mt-2 block rounded-md p-2 wrap-anywhere select-all">{setup.secret}</code>
                </details>
              </>
            ) : data.google ? (
              credential ? <p className="text-sm">Google account selected. Continue to confirm your changes.</p>
                : <GoogleButton pending={pending} onCredential={setCredential} />
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="current-password">Current password</Label>
                <Input id="current-password" name="password" type="password" autoComplete="current-password" required />
              </div>
            )}
            {action !== "setup" && !recentReset && (
              <div className="grid gap-2">
                <Label htmlFor="verification-code">{setup ? "Google Authenticator code" : "Fresh Google Authenticator code or unused recovery code"}</Label>
                <Input id="verification-code" name="code" required autoComplete="one-time-code"
                  inputMode={setup ? "numeric" : "text"} maxLength={setup ? 6 : 24} pattern={setup ? "[0-9]{6}" : undefined} />
              </div>
            )}
            {recentReset && <p className="text-sm">Your recent recovery sign-in counts as your second step.</p>}
            {failure && <p role="alert" className="text-destructive text-sm">{failure}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant={action === "disable" ? "destructive" : "default"}
                disabled={pending || (data.google && !setup && !credential)}>
                {actions[action]}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={reset}>Cancel</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
