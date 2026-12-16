import { CircleAlert, CircleCheck, Info } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

const CONFIG = {
  error: { Icon: CircleAlert, title: "Something went wrong", variant: "destructive" },
  success: { Icon: CircleCheck, title: "Success", variant: "success" },
  info: { Icon: Info, title: "Note", variant: "default" },
};

export default function AppMessage({ message }) {
  if (!message?.text) return null;

  const { Icon, title, variant } = CONFIG[message.type] ?? CONFIG.info;

  return (
    <Alert variant={variant}>
      <Icon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message.text}</AlertDescription>
    </Alert>
  );
}
