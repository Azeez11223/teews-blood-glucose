import { createContext, useContext, useState } from "react";
import { errorMessage } from "@/services/api";

export const Feedback = createContext(() => {});

export default function useAction() {
  const toast = useContext(Feedback);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function run(request, onSuccess) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const { data } = await request();
      if (data.message) toast(data.message);
      onSuccess?.(data);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return { run, pending, error };
}
