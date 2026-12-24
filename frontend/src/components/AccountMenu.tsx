import { useState } from "react";
import { LogOut, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Menu, menuItem } from "@/components/Menu";
import { useSession } from "@/context/SessionContext";

const buttonClass =
  "flex h-10 min-w-10 items-center justify-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground sm:px-3";

/** "Sign in", or the person's name with what they can do. */
export function AccountMenu() {
  const { ready, canSignIn, user, signIn, signOut, deleteAccount } = useSession();
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (!user) {
    if (ready && !canSignIn) return null;
    const start = () => {
      setLeaving(true);
      signIn().catch((err: Error) => { toast.error(err.message); setLeaving(false); });
    };
    // Keeps its place while the server is asked, so the bar does not jump.
    return (
      <button type="button" onClick={start} disabled={leaving} className={`${buttonClass} ${ready ? "" : "invisible"}`}>
        <UserRound className="h-4 w-4 sm:hidden" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Sign in</span>
      </button>
    );
  }

  return (
    <>
      <Menu
        label={`Account: ${user.login}`} align="right" buttonClassName={buttonClass}
        button={<>
          <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden max-w-32 truncate sm:block">{user.login}</span>
        </>}
      >
        {(close) => (
          <>
            <p className="truncate px-3 py-2 text-sm text-muted-foreground">Signed in as {user.login}</p>
            <button
              type="button" className={menuItem}
              onClick={() => { close(); signOut().catch((err: Error) => toast.error(err.message)); }}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />Sign out
            </button>
            <button type="button" className={menuItem} onClick={() => { close(); setDeleting(true); }}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />Delete account
            </button>
          </>
        )}
      </Menu>
      {deleting && (
        <ConfirmDialog
          title="Delete your account?" action="Delete account"
          onConfirm={deleteAccount} onClose={() => setDeleting(false)}
        >
          <p>This deletes your GitHub name and number, your scans and their reports. Links to those reports stop working. It cannot be undone.</p>
          <p>A report stays if somebody else asked for the same scan. Backups keep a copy for a limited time.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
