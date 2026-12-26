import { useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { PRODUCT_NAME } from "../lib/branding.js";
import { isAnalysisPath, navGroupsForRole } from "../lib/nav.js";
import { clearMarkDrafts, countMarkDrafts } from "../lib/markDrafts.js";
import { isLeadership, isPlatformAdmin } from "../lib/roles.js";
import { useConfirm } from "./ConfirmDialog.jsx";
import { PageHelpHint } from "./HelpHint.jsx";
import NotificationBell, { NotificationProvider } from "./NotificationBell.jsx";
import PoweredBy from "./PoweredBy.jsx";
import WorkspaceChip from "./WorkspaceChip.jsx";
import MobileTaskBar from "./MobileTaskBar.jsx";

const ROLE_LABEL = {
  PLATFORM_ADMIN: "Platform admin",
  PRINCIPAL: "Principal",
  EXAM_COORDINATOR: "Exam Coordinator",
  TEACHER: "Teacher",
};

function MenuIcon({ open }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {open ? (
        <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
      ) : (
        <>
          <path d="M4 7h16" strokeLinecap="round" />
          <path d="M4 12h16" strokeLinecap="round" />
          <path d="M4 17h16" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

const NAV_ICON_PATHS = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.2" />
      <rect x="14" y="3" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="7" height="7" rx="1.2" />
      <rect x="14" y="14" width="7" height="7" rx="1.2" />
    </>
  ),
  analysis: (
    <>
      <path d="M4 19V5" strokeLinecap="round" />
      <path d="M4 19h16" strokeLinecap="round" />
      <path d="M8 16v-5" strokeLinecap="round" />
      <path d="M12 16V8" strokeLinecap="round" />
      <path d="M16 16v-8" strokeLinecap="round" />
    </>
  ),
  pending: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  staff: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" strokeLinecap="round" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M15.5 19a4.5 4.5 0 0 1 5.5-4.2" strokeLinecap="round" />
    </>
  ),
  records: (
    <>
      <path d="M5 4h10l4 4v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" strokeLinejoin="round" />
      <path d="M14 4v4h4" strokeLinejoin="round" />
      <path d="M8 13h8M8 17h5" strokeLinecap="round" />
    </>
  ),
  school: (
    <>
      <path d="M3 21h18" strokeLinecap="round" />
      <path d="M5 21V9l7-5 7 5v12" strokeLinejoin="round" />
      <path d="M9 21v-6h6v6" strokeLinejoin="round" />
      <path d="M9 12h.01M15 12h.01" strokeLinecap="round" />
    </>
  ),
  register: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="1.5" />
      <path d="M9 8h6M9 12h6M9 16h4" strokeLinecap="round" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V7" strokeLinecap="round" />
      <path d="M8.5 10.5 12 7l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 19h14" strokeLinecap="round" />
    </>
  ),
  lists: (
    <>
      <path d="M8 7h12M8 12h12M8 17h12" strokeLinecap="round" />
      <path d="M4 7h.01M4 12h.01M4 17h.01" strokeLinecap="round" />
    </>
  ),
  tickets: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M8 9h5M8 12h8M8 15h4" strokeLinecap="round" />
      <rect x="14.5" y="8" width="3.5" height="4.5" rx="0.5" />
    </>
  ),
  photos: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <circle cx="9" cy="10" r="2" />
      <path d="M4.5 17.5 9 13l3 3 3.5-4.5 4 5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  audit: (
    <>
      <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8z" strokeLinejoin="round" />
      <path d="M14 3v5h5" strokeLinejoin="round" />
      <path d="M9 13h6M9 17h4" strokeLinecap="round" />
    </>
  ),
  late: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16.5 5.5 18 4" strokeLinecap="round" />
    </>
  ),
  classes: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M3 10h18" strokeLinecap="round" />
      <path d="M8 14h.01M12 14h.01M16 14h.01" strokeLinecap="round" />
    </>
  ),
  subjects: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v16H6.5A2.5 2.5 0 0 0 4 21.5z" strokeLinejoin="round" />
      <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v16h5.5A2.5 2.5 0 0 1 20 21.5z" strokeLinejoin="round" />
    </>
  ),
  teachers: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" strokeLinecap="round" />
      <path d="M12 11.5v2" strokeLinecap="round" />
    </>
  ),
  timetable: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="1.5" />
      <path d="M3 10h18" strokeLinecap="round" />
      <path d="M8 3v4M16 3v4" strokeLinecap="round" />
      <path d="M7 14h2M11 14h2M15 14h2M7 17h2M11 17h2" strokeLinecap="round" />
    </>
  ),
  students: (
    <>
      <path d="M12 3 3 8l9 5 9-5-9-5z" strokeLinejoin="round" />
      <path d="M5 11.5V17c0 .8 3.1 3 7 3s7-2.2 7-3v-5.5" strokeLinejoin="round" />
    </>
  ),
  compare: (
    <>
      <path d="M7 7h10" strokeLinecap="round" />
      <path d="M14 4l3 3-3 3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 17H7" strokeLinecap="round" />
      <path d="M10 14l-3 3 3 3" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  board: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
      <path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" />
    </>
  ),
  cpd: (
    <>
      <path d="M12 3v4" strokeLinecap="round" />
      <path d="M8 7h8l-1.5 12h-5L8 7z" strokeLinejoin="round" />
      <path d="M10 11h4M10 14h4" strokeLinecap="round" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M9.5 9.5a2.5 2.5 0 0 1 4.6 1.2c0 1.5-1.5 2-1.5 3" strokeLinecap="round" />
      <path d="M12 16.5h.01" strokeLinecap="round" />
    </>
  ),
};

function NavIcon({ name, size = 16 }) {
  const paths = NAV_ICON_PATHS[name];
  if (!paths) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="shrink-0 opacity-80"
      aria-hidden="true"
    >
      {paths}
    </svg>
  );
}

function SchoolBrand({ school, compact = false }) {
  const [logoUrl, setLogoUrl] = useState(null);

  useEffect(() => {
    if (!school?.hasLogo) {
      setLogoUrl(null);
      return undefined;
    }
    let url;
    let cancelled = false;
    fetch("/api/school/logo", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        url = URL.createObjectURL(blob);
        setLogoUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [school?.hasLogo, school?.updatedAt]);

  const title = school?.shortName || school?.name || PRODUCT_NAME;
  const subtitle = school?.shortName && school?.name ? school.name : "School performance suite";

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {logoUrl ? (
        <img src={logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-md bg-white object-contain p-0.5" />
      ) : null}
      <div className="min-w-0">
        <div className={`font-serif leading-tight truncate ${compact ? "text-lg" : "text-xl"}`}>{title}</div>
        {!compact && <div className="mt-1 text-xs text-cream/60 truncate">{subtitle}</div>}
      </div>
    </div>
  );
}

export default function Layout() {
  const { user, logout, classTeacherOf, features, capabilities, optimistic } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingCount, setPendingCount] = useState(null);
  const [missingCount, setMissingCount] = useState(null);
  const [lateEntryCount, setLateEntryCount] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [desktopNav, setDesktopNav] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : false
  );
  const [school, setSchool] = useState(null);
  const navId = useId();
  const menuButtonRef = useRef(null);
  const asideRef = useRef(null);
  const restoreMenuFocus = useRef(false);
  const menuModal = navOpen && !desktopNav;
  const leadership = isLeadership(user.role);
  const platform = isPlatformAdmin(user.role);
  const confirm = useConfirm();
  const analysisOpen = isAnalysisPath(location.pathname);
  const groups = navGroupsForRole(user.role, { classTeacherOf, features, capabilities });

  const examQueueCount =
    pendingCount == null && missingCount == null
      ? null
      : (Number(pendingCount) || 0) + (Number(missingCount) || 0);
  // The principal desk and school overview render their own working-exam and school-level
  // controls and keep them in sync with the workspace. A second pair here is a different
  // control for the same choice.
  const pageOwnsExamScope =
    location.pathname === "/analysis/school" ||
    (location.pathname === "/" && user.role === "PRINCIPAL");
  const badges = {
    pending: pendingCount,
    missing: missingCount,
    examQueue: examQueueCount,
    lateEntry: lateEntryCount,
  };

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (platform || optimistic) return undefined;
    let cancelled = false;
    api("/api/school")
      .then((s) => {
        if (!cancelled) setSchool(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [platform, optimistic]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    function sync() {
      setDesktopNav(mq.matches);
      if (mq.matches) setNavOpen(false);
    }
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!menuModal) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const aside = asideRef.current;

    function focusables() {
      if (!aside) return [];
      return [...aside.querySelectorAll("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter(
        (el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0
      );
    }

    focusables()[0]?.focus();

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        restoreMenuFocus.current = true;
        setNavOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!aside.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [menuModal]);

  useEffect(() => {
    if (navOpen || !restoreMenuFocus.current) return;
    restoreMenuFocus.current = false;
    menuButtonRef.current?.focus();
  }, [navOpen]);

  useEffect(() => {
    if (!leadership || optimistic) return;
    let cancelled = false;
    let badgeTimer;

    async function loadBadges() {
      // Prefer count-only endpoints. Never fall back to full pending-uploads /
      // mark-access lists — those chew the analytics rate limit and feel like
      // a hung UI when badges refresh on focus.
      const pendingPromise = api("/api/analytics/awaiting-approvals?countOnly=1")
        .then((d) => Number(d.count) || 0)
        .catch(() => null);
      const missingPromise = api("/api/analytics/pending-uploads?countOnly=1")
        .then((d) => Number(d.pendingTeacherCount) || 0)
        .catch(() => null);
      const latePromise = api("/api/mark-access/count?status=PENDING")
        .then((d) => Number(d.count) || 0)
        .catch(() => null);

      const [pending, missing, late] = await Promise.all([pendingPromise, missingPromise, latePromise]);
      if (cancelled) return;
      if (pending != null) setPendingCount(pending);
      if (missing != null) setMissingCount(missing);
      if (late != null) setLateEntryCount(late);
    }

    badgeTimer = window.setTimeout(loadBadges, 150);
    const id = setInterval(loadBadges, 60000);
    function onFocus() {
      loadBadges();
    }
    function onVisibility() {
      if (document.visibilityState === "visible") loadBadges();
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(badgeTimer);
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [leadership, optimistic]);

  async function signOut() {
    closeNav();
    const unsaved = countMarkDrafts(user.id);
    if (
      unsaved &&
      !(await confirm({
        title: `Sign out and lose ${unsaved} unsaved mark${unsaved === 1 ? "" : "s"}?`,
        message: "Signing out clears marks you typed but did not save. Go back to the mark register to save them.",
        confirmLabel: "Sign out",
        cancelLabel: "Stay signed in",
        tone: "danger",
      }))
    ) {
      return;
    }
    clearMarkDrafts(user.id);
    logout();
    navigate("/login");
  }

  function closeNav({ restoreFocus = false } = {}) {
    setNavOpen(false);
    if (restoreFocus) menuButtonRef.current?.focus();
  }

  const sidebar = (
    <>
      <div className="px-5 py-5 border-b border-white/10 shrink-0 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {platform ? (
            <>
              <div className="font-serif text-xl leading-tight">Platform console</div>
              <div className="mt-1 text-xs text-cream/60 truncate">Manage every school</div>
            </>
          ) : (
            <SchoolBrand school={school || user.school} />
          )}
        </div>
        <button
          type="button"
          className="lg:hidden -mr-1 inline-flex min-h-[2.75rem] min-w-[2.75rem] items-center justify-center rounded-lg p-2 text-cream/70 hover:bg-white/5 hover:text-cream"
          aria-label="Close menu"
          onClick={() => closeNav({ restoreFocus: true })}
        >
          <MenuIcon open />
        </button>
      </div>
      <nav id={navId} className="flex-1 min-h-0 px-3 py-4 space-y-4 overflow-y-auto overscroll-contain">
        {groups.map((group) => (
          <div key={group.id}>
            {group.label && (
              <div className="px-3 mb-1.5 text-[10px] font-medium uppercase tracking-wider text-cream/60">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) =>
                item.expandable ? (
                  <AnalysisNav
                    key={item.id}
                    item={item}
                    analysisOpen={analysisOpen}
                    pathname={location.pathname}
                    onNavigate={closeNav}
                  />
                ) : (
                  <SideLink
                    key={item.id}
                    to={item.to}
                    label={item.label}
                    end={item.end}
                    icon={item.icon}
                    badge={item.badgeKey ? badges[item.badgeKey] : null}
                    showZeroBadge={item.badgeKey === "pending" || item.badgeKey === "examQueue"}
                    onNavigate={closeNav}
                  />
                )
              )}
            </div>
          </div>
        ))}
      </nav>
      <div className="px-5 py-4 border-t border-white/10 shrink-0 safe-pb">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link to="/profile" onClick={closeNav} className="flex min-h-[2.75rem] items-center text-sm font-medium truncate hover:text-white">
              {user.name}
            </Link>
            <div className="text-xs text-cream/60">{user.roleTitle || ROLE_LABEL[user.role]}</div>
          </div>
          <div className="hidden lg:block">{!platform && <NotificationBell />}</div>
        </div>
        <button
          className="mt-3 inline-flex min-h-[2.75rem] items-center text-xs text-cream/70 hover:text-white"
          onClick={signOut}
        >
          Sign out
        </button>
        <div className="mt-4">
          <PoweredBy tone="dark" />
        </div>
      </div>
    </>
  );

  return (
    <NotificationProvider>
      <div className="h-[100dvh] flex overflow-hidden bg-paper">
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <header
          className="lg:hidden fixed top-0 inset-x-0 z-40 border-b border-ink-900/10 bg-ink-950 text-cream"
          inert={menuModal ? true : undefined}
        >
          <div className="safe-pt">
            <div className="flex h-14 items-center gap-2 px-3">
              <button
                ref={menuButtonRef}
                type="button"
                className="inline-flex min-h-[2.75rem] min-w-[2.75rem] items-center justify-center rounded-lg p-2 text-cream/80 hover:bg-white/5 hover:text-cream"
                aria-label={navOpen ? "Close menu" : "Open menu"}
                aria-expanded={navOpen}
                aria-controls={navId}
                onClick={() => setNavOpen((v) => !v)}
              >
                <MenuIcon open={navOpen} />
              </button>
              <Link to={platform ? "/platform" : "/"} className="min-w-0 flex-1" onClick={closeNav}>
                {platform ? (
                  <div className="font-serif text-lg leading-tight truncate">Platform console</div>
                ) : (
                  <SchoolBrand school={school || user.school} compact />
                )}
              </Link>
              {!platform && !pageOwnsExamScope && (
                <div className="hidden sm:block">
                  <WorkspaceChip compact />
                </div>
              )}
              {!platform && <NotificationBell />}
            </div>
          </div>
        </header>

        {navOpen && (
          <button
            type="button"
            className="lg:hidden fixed inset-0 z-40 bg-ink-950/50 backdrop-blur-[1px]"
            aria-label="Close menu overlay"
            tabIndex={-1}
            onClick={() => closeNav({ restoreFocus: true })}
          />
        )}

        <aside
          ref={asideRef}
          className={`fixed lg:static inset-y-0 left-0 z-50 flex h-full w-[min(18rem,88vw)] shrink-0 flex-col overflow-hidden bg-ink-950 text-cream shadow-2xl transition-transform duration-200 ease-out lg:w-64 lg:shadow-none lg:translate-x-0 ${
            navOpen ? "translate-x-0" : "-translate-x-full"
          }`}
          inert={!desktopNav && !navOpen ? true : undefined}
          aria-hidden={!desktopNav && !navOpen ? true : undefined}
        >
          {sidebar}
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 h-full overflow-y-auto overscroll-y-contain overflow-x-clip pt-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:pt-0"
          inert={menuModal ? true : undefined}
        >
          <div className="max-w-7xl mx-auto w-full min-w-0 px-3 py-4 sm:px-6 sm:py-8">
            {!platform && !pageOwnsExamScope && (
              <div className="mb-4 hidden lg:flex lg:justify-end">
                <WorkspaceChip tone="light" />
              </div>
            )}
            <Outlet />
          </div>
          <div className="h-16 lg:hidden" aria-hidden="true" />
        </main>
        <div inert={menuModal ? true : undefined}>
          <MobileTaskBar />
        </div>
      </div>
    </NotificationProvider>
  );
}

function AnalysisNav({ item, analysisOpen, pathname, onNavigate }) {
  const [manualOpen, setManualOpen] = useState(false);
  // Expand when already under analysis, when the hub is open, or when the user toggles the section.
  // Parent is a disclosure — not a link to the hub — so users pick a report once, not twice.
  const open = analysisOpen || pathname === item.to || manualOpen;
  const onHub = pathname === item.to;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setManualOpen((v) => !v)}
        className={`flex min-h-[2.75rem] w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm text-left ${
          open || onHub ? "bg-white/10 text-white" : "text-cream/70 hover:bg-white/5 hover:text-cream"
        }`}
      >
        <NavIcon name={item.icon} />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        <span className="text-[10px] text-cream/60" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && item.children?.length > 0 && (
        <div className="ml-3 mt-1 space-y-0.5 border-l border-white/10 pl-2">
          {item.children.map((child) => (
            <SideLink key={child.id} to={child.to} label={child.label} icon={child.icon} onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

function SideLink({ to, label, end, badge, icon, onNavigate, showZeroBadge }) {
  const showBadge = badge != null && (showZeroBadge || badge > 0);
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `flex min-h-[2.75rem] items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm ${
          isActive ? "bg-white/10 text-white" : "text-cream/70 hover:bg-white/5 hover:text-cream"
        }`
      }
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {icon && <NavIcon name={icon} />}
        <span className="truncate">{label}</span>
      </span>
      {showBadge && (
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
            badge > 0 ? "bg-clay-500 text-white" : "bg-white/10 text-cream/70"
          }`}
        >
          {badge}
        </span>
      )}
    </NavLink>
  );
}

export function PageHeader({ title, subtitle, actions, breadcrumb, help }) {
  return (
    <div className="mb-5 sm:mb-6">
      {breadcrumb}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl sm:text-3xl leading-tight flex items-center gap-2 flex-wrap">
            <span>{title}</span>
            <PageHelpHint help={help} />
          </h1>
          {subtitle && <p className="mt-1 text-sm text-ink-700/80">{subtitle}</p>}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:max-w-none sm:justify-end">{actions}</div>
        )}
      </div>
    </div>
  );
}

export function Kpi({ label, value, to, warn }) {
  const inner = (
    <div className={`card p-3.5 sm:p-4 ${to ? "hover:border-clay-500" : ""} ${warn ? "border-clay-500/40" : ""}`}>
      <div className="text-[10px] sm:text-xs uppercase tracking-wide text-ink-700/80">{label}</div>
      <div className={`mt-1 font-serif text-2xl sm:text-3xl ${warn ? "text-clay-600" : ""}`}>{value ?? "—"}</div>
    </div>
  );
  return to ? <Link to={to} className="block">{inner}</Link> : inner;
}
