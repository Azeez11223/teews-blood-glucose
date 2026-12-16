import { Coffee, Moon, Sun, Sunrise } from "lucide-react";

export const slots = {
  "Morning fasting": { label: "Morning (fasting)", icon: Sunrise, color: "text-amber-600 dark:text-amber-300" },
  "After breakfast": { label: "After breakfast", icon: Coffee, color: "text-orange-600 dark:text-orange-300" },
  "After lunch": { label: "After lunch", icon: Sun, color: "text-primary" },
  "After dinner": { label: "After dinner", icon: Moon, color: "text-indigo-500 dark:text-indigo-300" },
};
