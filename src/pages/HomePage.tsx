import { Navigate } from "react-router-dom";

import { shopModules, useMe } from "../lib/queries";

/** Where "/" (and the login) lands: Generate, or the Instagram tab for a shop with only Instagram on. */
export function HomePage() {
  const { data: me, isLoading, isError } = useMe();

  if (isLoading) {
    return (
      <main className="screen screen-centered">
        <div className="spinner" aria-label="Loading" />
      </main>
    );
  }

  const modules = shopModules(isError ? undefined : me);
  if (!modules.fabrics && modules.instagram) return <Navigate to="/instagram" replace />;
  return <Navigate to="/generate" replace />;
}
