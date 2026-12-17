import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import useResource from "@/hooks/useResource";

let loading;
let initialized;

// Google Identity Services has one callback per page, shared by the login,
// registration and security screens. Only the mounted screen should receive it.
function connectGoogle(id, clientId, receive) {
  if (initialized?.id !== id || initialized?.clientId !== clientId) {
    const instance = { id, clientId };
    id.initialize({
      client_id: clientId,
      auto_select: false,
      callback: response => instance.receive?.(response.credential),
    });
    initialized = instance;
  }
  const instance = initialized;
  instance.receive = receive;
  return () => {
    if (instance.receive === receive) instance.receive = null;
  };
}

function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = () => resolve(window.google?.accounts?.id);
      script.onerror = () => {
        loading = null;
        script.remove();
        reject(new Error("Google sign-in unavailable"));
      };
      document.head.append(script);
    });
  }
  return loading;
}

export default function GoogleButton({ onCredential, pending, signup = false }) {
  const { data, error } = useResource("/auth/google/config");
  const clientId = data?.clientId;
  const [failed, setFailed] = useState(false);
  const container = useRef(null);
  const receive = useEffectEvent(credential => {
    if (!pending && credential) onCredential(credential);
  });

  useEffect(() => {
    if (!clientId) return;
    const target = container.current;
    let active = true;
    let disconnect;
    loadGoogle().then(id => {
      if (!active) return;
      disconnect = connectGoogle(id, clientId, credential => receive(credential));
      id.renderButton(target, {
        type: "standard", theme: "outline", size: "large", text: signup ? "signup_with" : "signin_with",
        width: Math.min(400, target.clientWidth),
      });
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      disconnect?.();
      target.replaceChildren();
    };
  }, [clientId, signup]);

  if (!clientId || failed) {
    return (
      <div className="grid gap-1.5 text-center">
        <Button type="button" variant="outline" className="h-10 disabled:opacity-75" disabled>
          <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.92 3.27-4.75 3.27-8.1Z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.57-2.77c-.98.66-2.23 1.05-3.71 1.05-2.87 0-5.3-1.94-6.17-4.55H2.14v2.84A11 11 0 0 0 12 23Z" />
            <path fill="#FBBC05" d="M5.83 14.08a6.6 6.6 0 0 1 0-4.16V7.08H2.14a11 11 0 0 0 0 9.84Z" />
            <path fill="#EA4335" d="M12 5.37c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.56 10.56 0 0 0 12 1a11 11 0 0 0-9.86 6.08l3.69 2.84C6.7 7.31 9.13 5.37 12 5.37Z" />
          </svg>
          {signup ? "Sign up" : "Sign in"} with Google
        </Button>
        {(data || error || failed) && (
          <p className="text-muted-foreground text-xs" role="status">
            {failed || error ? "Google sign-in is unavailable. Please reload to try again."
              : "Google sign-in isn’t configured yet."}
          </p>
        )}
      </div>
    );
  }
  return <div ref={container} inert={pending} className="flex min-h-10 min-w-0 justify-center" />;
}
