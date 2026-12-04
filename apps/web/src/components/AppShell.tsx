import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Menu, X } from "lucide-react";

export interface SidebarItem {
  id: string;
  label: string;
  icon: ReactNode;
  badge?: string | number;
  group?: string;
}

export function AppShell({
  variant,
  portalTag,
  portalTitle,
  userName,
  userRoleLabel,
  items,
  activeId,
  onSelect,
  quickSummary,
  children,
}: {
  variant: "seller" | "buyer" | "admin";
  portalTag: string;
  portalTitle: string;
  userName: string;
  userRoleLabel: string;
  items: SidebarItem[];
  activeId: string;
  onSelect: (id: string) => void;
  quickSummary?: ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const userInitial = (userName.trim()[0] ?? "U").toUpperCase();

  const groupedItems = items.reduce<Array<{ group: string | null; items: SidebarItem[] }>>(
    (acc, item) => {
      const groupName = item.group ?? null;
      const existing = acc.find((entry) => entry.group === groupName);
      if (existing) {
        existing.items.push(item);
      } else {
        acc.push({ group: groupName, items: [item] });
      }
      return acc;
    },
    []
  );

  const sidebarContent = (isMobile: boolean) => {
    const isCompact = collapsed && !isMobile;
    return (
      <div className={`saas-sidebar-inner ${isCompact ? "is-collapsed" : ""}`}>
        <div className="saas-sidebar-top">
          {!isCompact && (
            <div className="saas-sidebar-brand">
              <span className={`saas-portal-pill saas-portal-pill-${variant}`}>{portalTag}</span>
              <h1 className="saas-sidebar-title">{portalTitle}</h1>
            </div>
          )}
          {!isMobile ? (
            <button
              type="button"
              className="saas-collapse-btn"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setCollapsed((c) => !c)}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
          ) : (
            <button
              type="button"
              className="saas-collapse-btn"
              aria-label="Close navigation menu"
              onClick={() => setMobileOpen(false)}
            >
              <X size={15} />
            </button>
          )}
        </div>

        <nav className="saas-sidebar-nav" aria-label={`${portalTitle} navigation`}>
          {groupedItems.map((section, sectionIdx) => (
            <div key={section.group ?? `grp-${sectionIdx}`} className="saas-nav-group">
              {!isCompact && section.group && (
                <div className="saas-nav-group-label">{section.group}</div>
              )}
              {section.items.map((item) => {
                const isActive = item.id === activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    className={`saas-nav-item ${isActive ? "active" : ""}`}
                    onClick={() => {
                      onSelect(item.id);
                      setMobileOpen(false);
                    }}
                    title={isCompact ? item.label : undefined}
                  >
                    {isActive && (
                      <motion.span
                        layoutId={`active-sidebar-glow-${variant}`}
                        className="saas-nav-active-pill"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      />
                    )}
                    <span className="saas-nav-icon">{item.icon}</span>
                    {!isCompact && (
                      <>
                        <span className="saas-nav-label">{item.label}</span>
                        {item.badge !== undefined && (
                          <span className="saas-nav-badge tabular-nums">{item.badge}</span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {!isCompact && quickSummary && (
          <div className="saas-sidebar-summary">{quickSummary}</div>
        )}

        <div className="saas-sidebar-user">
          <div className="saas-avatar" aria-hidden="true">
            {userInitial}
          </div>
          {!isCompact && (
            <div style={{ minWidth: 0 }}>
              <div className="saas-user-name">{userName}</div>
              <div className="saas-user-role">{userRoleLabel}</div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={`saas-workspace saas-workspace-${variant}`}>
      <aside className={`saas-sidebar saas-sidebar-${variant} ${collapsed ? "collapsed" : ""}`}>
        {sidebarContent(false)}
      </aside>

      <div className="saas-mobile-bar">
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => setMobileOpen(true)}
        >
          <Menu size={15} />
          <span>{portalTitle}</span>
        </button>
        <span className={`saas-portal-pill saas-portal-pill-${variant}`}>{portalTag}</span>
      </div>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            className="saas-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setMobileOpen(false)}
          >
            <motion.aside
              className={`saas-drawer saas-sidebar-${variant}`}
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
            >
              {sidebarContent(true)}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="saas-workspace-main">
        <div className="saas-workspace-inner">{children}</div>
      </main>
    </div>
  );
}
