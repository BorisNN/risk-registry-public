import { useState } from "react";
import { Navigate } from "@tanstack/react-router";
import { authEnabled, signOut } from "./client";
import { useCurrentUser } from "./use-current-user";

export function RedirectToSignIn({ to = "/login" }: { to?: string }) {
  return <Navigate to={to} />;
}

export function UserButton() {
  const user = useCurrentUser();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  if (!user) return null;
  const label = user.displayName || user.primaryEmail || "Учётная запись";
  return (
    <div className="flex items-center gap-2">
      {user.profileImageUrl ? (
        <img
          src={user.profileImageUrl}
          alt=""
          className="h-8 w-8 rounded-full object-cover"
        />
      ) : (
        <span className="grid h-8 w-8 place-items-center rounded-full bg-black/10 text-sm font-medium dark:bg-white/20">
          {label.charAt(0).toUpperCase()}
        </span>
      )}
      <span className={authEnabled ? "text-sm font-medium" : "hidden text-sm font-medium sm:inline"}>{label}</span>
      {authEnabled && (
        <button
          type="button"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            setSignOutFailed(false);
            // Success leaves the page. On failure the cookie is still there,
            // so the button must come back and say so.
            void signOut("/login").catch(() => {
              setSigningOut(false);
              setSignOutFailed(true);
            });
          }}
          className="cursor-pointer text-sm underline-offset-4 opacity-70 hover:underline disabled:cursor-wait disabled:no-underline"
        >
          {signingOut ? "Выход…" : "Выйти"}
        </button>
      )}
      {signOutFailed ? (
        <span className="text-sm text-danger">Не удалось выйти. Повторите попытку.</span>
      ) : null}
    </div>
  );
}

