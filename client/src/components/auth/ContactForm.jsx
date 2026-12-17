import { useState } from "react";
import { ActionError, Field } from "@/components/Controls";
import { Button } from "@/components/ui/button";
import useAction from "@/hooks/useAction";
import api from "@/services/api";
import GoogleButton from "./GoogleButton";

export default function ContactForm({ account, administrative = false, onSaved }) {
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState(account.email ?? "");
  const [phone, setPhone] = useState(account.phone ?? "");
  const [credential, setCredential] = useState("");
  const action = useAction();
  const emailChanged = email.trim().toLowerCase() !== (account.email ?? "");
  const nameChanged = name.trim() !== account.name;
  const changed = emailChanged || nameChanged || phone.trim() !== (account.phone ?? "");
  const googleConfirm = emailChanged && !administrative && account.google;

  function submit(event) {
    event.preventDefault();
    if (!changed || (googleConfirm && !credential)) return;
    const body = {};
    if (nameChanged) body.name = name;
    if (phone.trim() !== (account.phone ?? "")) body.phone = phone.trim();
    if (emailChanged) {
      body.email = email;
      if (googleConfirm) body.credential = credential;
      else if (!administrative) body.password = new FormData(event.currentTarget).get("password");
    }
    const path = administrative ? `/admin/users/${account.id}/profile` : "/profile";
    action.run(() => api.patch(path, body), onSaved);
  }

  return (
    <form onSubmit={submit} className="grid min-w-0 gap-4">
      <Field label="Full name" value={name} onChange={e => setName(e.target.value)} required maxLength={100} />
      {nameChanged && account.role === "doctor" && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          Changing the doctor’s name requires a new review. Patient access pauses until approval.
        </p>
      )}
      <Field label="Phone number" type="tel" value={phone} onChange={e => setPhone(e.target.value)}
        maxLength={32} placeholder="Optional · include country code" autoComplete={administrative ? "off" : "tel"} />
      <Field label="Email address" type="email" value={email} required maxLength={150}
        autoComplete={administrative ? "off" : "email"} onChange={e => { setEmail(e.target.value); setCredential(""); }} />
      {emailChanged && (
        <div className="bg-muted/60 grid min-w-0 gap-3 rounded-lg p-3 text-sm">
          {administrative ? <p>Changing the email signs this user out and invalidates password reset codes.</p>
            : account.google ? (
              <>
                <p>Confirm with your original Google account. You’ll keep using that account to sign in.</p>
                {credential ? <Button type="button" variant="outline" onClick={() => setCredential("")}>Choose another Google account</Button>
                  : <GoogleButton onCredential={setCredential} pending={action.pending} />}
              </>
            ) : (
              <>
                <p>Use the new email to sign in and recover your password. Other sessions will end.</p>
                <Field name="password" label="Current password" type="password" required autoComplete="current-password" />
              </>
            )}
        </div>
      )}
      <ActionError error={action.error} />
      <Button className="justify-self-start" disabled={action.pending || !changed || (googleConfirm && !credential)}>
        Save profile
      </Button>
    </form>
  );
}
