import { Check, Monitor, Moon, Sun } from "lucide-react";

import { Menu, menuItem } from "@/components/Menu";
import { useTheme, type Theme } from "@/context/ThemeContext";

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/**
 * One button with three choices behind it. "System" is a choice of its own: a
 * switch between two cannot say "follow my computer".
 */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const { icon: Current, label } = OPTIONS.find((option) => option.value === theme)!;
  return (
    <Menu
      label={`Colour theme: ${label}`} align="right"
      button={<Current className="h-4 w-4" aria-hidden="true" />}
      buttonClassName="-mr-3 flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
    >
      {(close) => (
        <div role="radiogroup" aria-label="Colour theme">
          {OPTIONS.map(({ value, label: name, icon: Icon }) => (
            <button
              key={value} type="button" role="radio" aria-checked={theme === value}
              onClick={() => setTheme(value, close())} className={menuItem}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span className="flex-1">{name}</span>
              {theme === value && <Check className="h-4 w-4" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </Menu>
  );
}
