import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import type { Role } from "../../lib/api";
import { useAuth } from "./AuthContext";

interface ProtectedRouteProps {
  children: ReactNode;
  requiredRole?: Role;
}

/**
 * UX-only route guard. Backend API and PostgreSQL RLS enforce real authorization.
 */
export function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const { profile, loading } = useAuth();

  if (loading) {
    return <p role="status">Verifying session...</p>;
  }

  if (!profile) {
    return <Navigate to="/login" replace />;
  }

  if (requiredRole && !profile.roles.includes(requiredRole) && !profile.roles.includes("admin")) {
    return (
      <section aria-label="Unauthorized">
        <h1>Access Denied</h1>
        <p>Your account does not have permission to view this section.</p>
      </section>
    );
  }

  return <>{children}</>;
}
