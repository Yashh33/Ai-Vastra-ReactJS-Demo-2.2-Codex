import { Navigate, Outlet } from "react-router-dom";

import { shopModules, useMe } from "../lib/queries";

/** Generate / Browse / Carousel: a shop with Fabrics off (and Instagram on) goes to its Instagram tab.
 *  Every other shop sees these screens exactly as before (also while /me is still loading). */
export function FabricsRoute() {
  const { data: me } = useMe();
  const modules = shopModules(me);
  if (!modules.fabrics && modules.instagram) return <Navigate to="/instagram" replace />;
  return <Outlet />;
}
